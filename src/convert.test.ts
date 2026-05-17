/// <reference lib="deno.ns" />

import { convertFstabSources, hasConversionTarget } from "./convert.ts"
import { parseDeviceLinks } from "./device-links.ts"
import { parseLsblk } from "./lsblk.ts"

const assertEquals = <T>(actual: T, expected: T) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`)
  }
}

const lsblk = parseLsblk(
  'NAME="sda1" FSTYPE="ext4" LABEL="root" UUID="abc" PATH="/dev/sda1" SYMLINKS="disk/by-id/scsi-root" MOUNTPOINTS="/"\n' +
    'NAME="sda2" FSTYPE="ext4" LABEL="home" UUID="def" PATH="/dev/sda2" MOUNTPOINTS="/home"',
)

const links = parseDeviceLinks(
  "/dev/disk/by-path/pci-root -> ../../sda1\n" +
    "/dev/disk/by-path/pci-home -> ../../sda2\n" +
    "/dev/disk/by-id/scsi-home -> ../../sda2",
)

Deno.test("detects available conversion targets", () => {
  assertEquals(
    hasConversionTarget({ devices: lsblk.devices, links, target: "by-path" }),
    true,
  )
  assertEquals(
    hasConversionTarget({
      devices: lsblk.devices,
      links: [],
      target: "by-path",
    }),
    false,
  )
  assertEquals(
    hasConversionTarget({ devices: lsblk.devices, links: [], target: "by-id" }),
    true,
  )
  assertEquals(
    hasConversionTarget({
      devices: lsblk.devices,
      links: [],
      target: "by-uuid",
    }),
    true,
  )
})

Deno.test("converts fstab sources to by-path", () => {
  assertEquals(
    convertFstabSources({
      text: "UUID=abc / ext4 defaults 0 1\nUUID=def /home ext4 defaults 0 2",
      devices: lsblk.devices,
      links,
      target: "by-path",
    }),
    "/dev/disk/by-path/pci-root / ext4 defaults 0 1\n/dev/disk/by-path/pci-home /home ext4 defaults 0 2",
  )
})

Deno.test("converts fstab sources to by-id", () => {
  assertEquals(
    convertFstabSources({
      text:
        "/dev/disk/by-path/pci-root / ext4 defaults 0 1\nUUID=def /home ext4 defaults 0 2",
      devices: lsblk.devices,
      links,
      target: "by-id",
    }),
    "/dev/disk/by-id/scsi-root / ext4 defaults 0 1\n/dev/disk/by-id/scsi-home /home ext4 defaults 0 2",
  )
})

Deno.test("converts fstab sources to by-uuid", () => {
  assertEquals(
    convertFstabSources({
      text:
        "/dev/disk/by-path/pci-root / ext4 defaults 0 1\ntmpfs /tmp tmpfs defaults 0 0",
      devices: lsblk.devices,
      links,
      target: "by-uuid",
    }),
    "/dev/disk/by-uuid/abc / ext4 defaults 0 1\ntmpfs /tmp tmpfs defaults 0 0",
  )
})
