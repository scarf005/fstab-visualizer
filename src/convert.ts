import { parseFstab } from "./fstab.ts"
import { sourceDevice } from "./lsblk.ts"
import type { DeviceLink } from "./device-links.ts"
import type { LsblkDevice } from "./lsblk.ts"

export type ConversionTarget = "by-path" | "by-id" | "by-uuid"

type ConvertOptions = {
  text: string
  devices: LsblkDevice[]
  links: DeviceLink[]
  target: ConversionTarget
}

type AvailabilityOptions = {
  devices: LsblkDevice[]
  links: DeviceLink[]
  target: ConversionTarget
}

const targetPrefix = (target: ConversionTarget): string =>
  target === "by-path"
    ? "/dev/disk/by-path/"
    : target === "by-id"
      ? "/dev/disk/by-id/"
      : "/dev/disk/by-uuid/"

const deviceNames = (device: LsblkDevice): string[] =>
  [device.name, `/dev/${device.name}`, device.path].filter(Boolean)

const listedLinks = (device: LsblkDevice, links: DeviceLink[]): string[] =>
  links
    .filter((link) => deviceNames(device).includes(link.target))
    .map((link) => link.path)

export const targetSource = (
  device: LsblkDevice,
  links: DeviceLink[],
  target: ConversionTarget,
): string | undefined => {
  if (target === "by-uuid") {
    return device.uuid ? `/dev/disk/by-uuid/${device.uuid}` : undefined
  }
  const prefix = targetPrefix(target)
  return [...device.links, ...listedLinks(device, links)].find((link) =>
    link.startsWith(prefix),
  )
}

export const hasConversionTarget = ({
  devices,
  links,
  target,
}: AvailabilityOptions): boolean =>
  devices.some((device) => targetSource(device, links, target))

export const convertFstabSources = ({
  text,
  devices,
  links,
  target,
}: ConvertOptions): string =>
  parseFstab(text)
    .lines.map((line) => {
      if (line.kind !== "entry" || line.fields.length === 0) return line.raw
      const spec = line.fields[0]
      const device = sourceDevice(spec.text, devices, links)
      const replacement = device
        ? targetSource(device, links, target)
        : undefined
      return replacement && replacement !== spec.text
        ? `${line.raw.slice(0, spec.start)}${replacement}${line.raw.slice(
            spec.end,
          )}`
        : line.raw
    })
    .join("\n")
