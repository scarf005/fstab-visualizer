/// <reference lib="deno.ns" />

import { parseFstab } from "./fstab.ts"
import { parseDeviceLinks } from "./device-links.ts"
import { parseLsblk, verifyFstabWithLsblk } from "./lsblk.ts"
import type { Diagnostic } from "./fstab.ts"

const assertEquals = <T>(actual: T, expected: T) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`)
  }
}

const messages = (diagnostics: Diagnostic[]) =>
  diagnostics.map((item) => item.message)

const table =
  `NAME        FSTYPE LABEL UUID                                 MOUNTPOINTS
sda                                                               
├─sda1      vfat   EFI   1111-2222                            /boot
└─sda2      ext4   root  aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee /
sdb                                                               
└─sdb1      ext4   data  bbbbbbbb-1111-2222-3333-cccccccccccc /mnt/data
zram0       swap         zzzzzzzz-1111-2222-3333-aaaaaaaaaaaa [SWAP]`

Deno.test("parses lsblk table", () => {
  const parsed = parseLsblk(table)
  assertEquals(parsed.diagnostics, [])
  assertEquals(parsed.devices.length, 6)
  assertEquals(parsed.devices[1], {
    name: "sda1",
    fstype: "vfat",
    label: "EFI",
    uuid: "1111-2222",
    partlabel: "",
    partuuid: "",
    path: "/dev/sda1",
    links: [],
    mountpoints: ["/boot"],
  })
})

Deno.test("parses lsblk pairs", () => {
  const parsed = parseLsblk(
    'NAME="sda1" FSTYPE="ext4" LABEL="root" UUID="abc" MOUNTPOINTS="/"',
  )
  assertEquals(parsed.devices, [{
    name: "sda1",
    fstype: "ext4",
    label: "root",
    uuid: "abc",
    partlabel: "",
    partuuid: "",
    path: "/dev/sda1",
    links: [],
    mountpoints: ["/"],
  }])
})

Deno.test("parses optional identity columns", () => {
  const parsed = parseLsblk(
    'NAME="sda1" FSTYPE="ext4" LABEL="root" UUID="abc" PARTLABEL="Linux root" PARTUUID="part-abc" PATH="/dev/sda1" SYMLINKS="disk/by-id/scsi-0QEMU_QEMU_HARDDISK_drive0-part1 disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part1" MOUNTPOINTS="/"',
  )
  assertEquals(parsed.devices[0], {
    name: "sda1",
    fstype: "ext4",
    label: "root",
    uuid: "abc",
    partlabel: "Linux root",
    partuuid: "part-abc",
    path: "/dev/sda1",
    links: [
      "/dev/disk/by-id/scsi-0QEMU_QEMU_HARDDISK_drive0-part1",
      "/dev/disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part1",
    ],
    mountpoints: ["/"],
  })
})

Deno.test("parses device link listing", () => {
  assertEquals(
    parseDeviceLinks(
      "/dev/disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part1 -> ../../sda1\n" +
        "disk/by-id/scsi-0QEMU_QEMU_HARDDISK_drive0-part1 -> ../../sda1",
    ),
    [
      {
        path: "/dev/disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part1",
        target: "/dev/sda1",
      },
      {
        path: "/dev/disk/by-id/scsi-0QEMU_QEMU_HARDDISK_drive0-part1",
        target: "/dev/sda1",
      },
    ],
  )
})

Deno.test("parses multiline mountpoints", () => {
  const parsed = parseLsblk(`NAME  FSTYPE LABEL UUID MOUNTPOINTS
sda1  ext4   root  abc  /
                            /var/lib/machines`)
  assertEquals(parsed.devices[0].mountpoints, ["/", "/var/lib/machines"])
})

Deno.test("reports missing NAME", () => {
  assertEquals(messages(parseLsblk("FSTYPE UUID\next4 abc").diagnostics), [
    "lsblk: missing NAME",
  ])
})

Deno.test("reports missing FSTYPE", () => {
  assertEquals(messages(parseLsblk("NAME UUID\nsda1 abc").diagnostics), [
    "lsblk: missing FSTYPE",
  ])
})

Deno.test("empty lsblk has no diagnostics", () => {
  assertEquals(parseLsblk("\n").diagnostics, [])
})

Deno.test("verifies UUID source", () => {
  const fstab = parseFstab(
    "UUID=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee / ext4 defaults 0 1",
  )
  assertEquals(verifyFstabWithLsblk(fstab, parseLsblk(table)), [])
})

Deno.test("verifies LABEL source", () => {
  const fstab = parseFstab("LABEL=data /mnt/data ext4 defaults 0 2")
  assertEquals(verifyFstabWithLsblk(fstab, parseLsblk(table)), [])
})

Deno.test("verifies device path source", () => {
  const fstab = parseFstab("/dev/sdb1 /mnt/data ext4 defaults 0 2")
  assertEquals(verifyFstabWithLsblk(fstab, parseLsblk(table)), [])
})

Deno.test("verifies partition identity sources", () => {
  const lsblk = parseLsblk(
    'NAME="sda1" FSTYPE="ext4" LABEL="root" UUID="abc" PARTLABEL="Linux root" PARTUUID="part-abc" MOUNTPOINTS="/"',
  )
  assertEquals(
    verifyFstabWithLsblk(
      parseFstab("PARTUUID=part-abc / ext4 defaults 0 1"),
      lsblk,
    ),
    [],
  )
  assertEquals(
    verifyFstabWithLsblk(
      parseFstab("PARTLABEL=Linux\\040root / ext4 defaults 0 1"),
      lsblk,
    ),
    [],
  )
})

Deno.test("verifies /dev/disk aliases", () => {
  const lsblk = parseLsblk(
    'NAME="sda1" FSTYPE="ext4" LABEL="root" UUID="abc" PARTLABEL="Linux root" PARTUUID="part-abc" MOUNTPOINTS="/"',
  )
  const cases = [
    "/dev/disk/by-uuid/abc / ext4 defaults 0 1",
    "/dev/disk/by-label/root / ext4 defaults 0 1",
    "/dev/disk/by-partuuid/part-abc / ext4 defaults 0 1",
    "/dev/disk/by-partlabel/Linux\\040root / ext4 defaults 0 1",
  ]
  cases.forEach((line) =>
    assertEquals(verifyFstabWithLsblk(parseFstab(line), lsblk), [])
  )
})

Deno.test("verifies by-path source with device link listing", () => {
  const fstab = parseFstab(
    "/dev/disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part1 /boot vfat defaults 0 2",
  )
  const links = parseDeviceLinks(
    "/dev/disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part1 -> ../../sda1",
  )
  assertEquals(verifyFstabWithLsblk(fstab, parseLsblk(table), links), [])
})

Deno.test("verifies by-id source from lsblk symlinks", () => {
  const fstab = parseFstab(
    "/dev/disk/by-id/scsi-0QEMU_QEMU_HARDDISK_drive0-part1 /boot vfat defaults 0 2",
  )
  const lsblk = parseLsblk(
    'NAME="sda1" FSTYPE="vfat" LABEL="EFI" UUID="1111-2222" SYMLINKS="disk/by-id/scsi-0QEMU_QEMU_HARDDISK_drive0-part1" MOUNTPOINTS="/boot"',
  )
  assertEquals(verifyFstabWithLsblk(fstab, lsblk), [])
})

Deno.test("reports missing PARTUUID source", () => {
  const fstab = parseFstab("PARTUUID=part-missing / ext4 defaults 0 1")
  const lsblk = parseLsblk(
    'NAME="sda1" FSTYPE="ext4" LABEL="root" UUID="abc" PARTUUID="part-abc" MOUNTPOINTS="/"',
  )
  assertEquals(messages(verifyFstabWithLsblk(fstab, lsblk)), [
    "fstab PARTUUID part-missing not found in lsblk; did you mean PARTUUID=part-abc?",
  ])
})

Deno.test("reports missing by-path source", () => {
  const fstab = parseFstab(
    "/dev/disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part9 / ext4 defaults 0 1",
  )
  assertEquals(messages(verifyFstabWithLsblk(fstab, parseLsblk(table))), [
    "fstab source /dev/disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part9 not found in lsblk; add matching /dev/disk/by-* links",
  ])
})

Deno.test("reports missing source", () => {
  const fstab = parseFstab("UUID=missing / ext4 defaults 0 1")
  assertEquals(messages(verifyFstabWithLsblk(fstab, parseLsblk(table))), [
    "fstab UUID missing not found in lsblk; did you mean UUID=1111-2222?",
  ])
})

Deno.test("reports filesystem mismatch", () => {
  const fstab = parseFstab("UUID=1111-2222 /boot ext4 defaults 0 2")
  assertEquals(messages(verifyFstabWithLsblk(fstab, parseLsblk(table))), [
    "fstab ext4 ≠ lsblk vfat; set fstab type to vfat or change the device filesystem",
  ])
})

Deno.test("warns mountpoint mismatch", () => {
  const fstab = parseFstab(
    "UUID=bbbbbbbb-1111-2222-3333-cccccccccccc /wrong ext4 defaults 0 2",
  )
  assertEquals(messages(verifyFstabWithLsblk(fstab, parseLsblk(table))), [
    "fstab mount /wrong not in lsblk (/mnt/data); set fstab mountpoint to an lsblk path or mount the device there",
  ])
})

Deno.test("allows auto fs type", () => {
  const fstab = parseFstab("UUID=1111-2222 /boot auto defaults 0 2")
  assertEquals(verifyFstabWithLsblk(fstab, parseLsblk(table)), [])
})

Deno.test("skips tmpfs source", () => {
  const fstab = parseFstab("tmpfs /tmp tmpfs rw,nosuid,nodev 0 0")
  assertEquals(verifyFstabWithLsblk(fstab, parseLsblk(table)), [])
})

Deno.test("skips remote source", () => {
  const fstab = parseFstab("server:/export /mnt nfs4 defaults 0 0")
  assertEquals(verifyFstabWithLsblk(fstab, parseLsblk(table)), [])
})

Deno.test("skips none source", () => {
  const fstab = parseFstab("none /proc proc defaults 0 0")
  assertEquals(verifyFstabWithLsblk(fstab, parseLsblk(table)), [])
})

Deno.test("swap ignores [SWAP] mountpoint", () => {
  const fstab = parseFstab(
    "UUID=zzzzzzzz-1111-2222-3333-aaaaaaaaaaaa none swap sw 0 0",
  )
  assertEquals(verifyFstabWithLsblk(fstab, parseLsblk(table)), [])
})

Deno.test("propagates lsblk diagnostics", () => {
  const fstab = parseFstab("UUID=x / ext4 defaults 0 1")
  assertEquals(
    messages(verifyFstabWithLsblk(fstab, parseLsblk("FSTYPE\next4"))),
    [
      "lsblk: missing NAME",
    ],
  )
})
