import { decodeFstabEscapes } from "./fstab.ts"
import type { Diagnostic, Field, ParsedFstab } from "./fstab.ts"
import type { DeviceLink } from "./device-links.ts"
import { devicePath } from "./device-links.ts"

export type LsblkDevice = {
  name: string
  fstype: string
  label: string
  uuid: string
  partlabel: string
  partuuid: string
  path: string
  links: string[]
  mountpoints: string[]
}

export type ParsedLsblk = {
  devices: LsblkDevice[]
  diagnostics: Diagnostic[]
}

type Column = {
  name: string
  start: number
}

const pseudoTypes = new Set([
  "binfmt_misc",
  "bpf",
  "cgroup",
  "cgroup2",
  "configfs",
  "debugfs",
  "devpts",
  "devtmpfs",
  "efivarfs",
  "fusectl",
  "hugetlbfs",
  "mqueue",
  "overlay",
  "proc",
  "pstore",
  "ramfs",
  "securityfs",
  "sysfs",
  "tmpfs",
  "tracefs",
])

const remoteTypes = new Set(["cifs", "nfs", "nfs4", "smb3", "sshfs"])

const diagnostic = (message: string): Diagnostic => ({
  line: 0,
  column: 0,
  severity: "warn",
  message,
})

const fieldDiagnostic = (
  field: Field,
  severity: Diagnostic["severity"],
  message: string,
): Diagnostic => ({
  line: 0,
  column: field.start + 1,
  severity,
  message,
})

const fstabDiagnostic = (
  line: number,
  field: Field,
  severity: Diagnostic["severity"],
  message: string,
): Diagnostic => ({
  ...fieldDiagnostic(field, severity, message),
  line,
})

const unquote = (value: string): string =>
  value.replace(/^"|"$/g, "").replace(/\\"/g, '"')

const cleanName = (name: string): string =>
  name.trim().replace(/^[^A-Za-z0-9/]+/, "")

const diskEscapes = (value: string): string =>
  value.replace(/\\x([0-9A-Fa-f]{2})/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16)),
  )

const sourceText = (value: string): string =>
  diskEscapes(decodeFstabEscapes(value))

const sourceValue = (spec: string, prefix: string): string | undefined =>
  spec.startsWith(prefix) ? sourceText(spec.slice(prefix.length)) : undefined

const deviceNames = (device: LsblkDevice): string[] => {
  const name = cleanName(device.name)
  return [name, `/dev/${name}`, device.path].filter(Boolean)
}

const deviceLinks = (device: LsblkDevice): string[] => [
  ...device.links,
  ...(device.uuid ? [`/dev/disk/by-uuid/${device.uuid}`] : []),
  ...(device.label ? [`/dev/disk/by-label/${device.label}`] : []),
  ...(device.partuuid ? [`/dev/disk/by-partuuid/${device.partuuid}`] : []),
  ...(device.partlabel ? [`/dev/disk/by-partlabel/${device.partlabel}`] : []),
]

const parseColumns = (header: string): Column[] =>
  [...header.matchAll(/\S+/g)].map((match) => ({
    name: match[0],
    start: match.index ?? 0,
  }))

const cell = (line: string, columns: Column[], name: string): string => {
  const index = columns.findIndex((column) => column.name === name)
  if (index === -1) return ""
  const start = columns[index].start
  const end = columns[index + 1]?.start ?? line.length
  return line.slice(start, end).trim()
}

const linksFrom = (value: string): string[] =>
  value.split(/\s+/).filter(Boolean).map(devicePath)

const parseTable = (text: string): ParsedLsblk => {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "")
  if (lines.length === 0) return { devices: [], diagnostics: [] }

  const columns = parseColumns(lines[0])
  const names = new Set(columns.map((column) => column.name))
  if (!names.has("NAME")) {
    return { devices: [], diagnostics: [diagnostic("lsblk: missing NAME")] }
  }
  if (!names.has("FSTYPE")) {
    return { devices: [], diagnostics: [diagnostic("lsblk: missing FSTYPE")] }
  }

  const devices: LsblkDevice[] = []
  lines.slice(1).forEach((line) => {
    const rawName = cell(line, columns, "NAME")
    const mountpoint =
      cell(line, columns, "MOUNTPOINTS") || cell(line, columns, "MOUNTPOINT")
    if (!rawName && mountpoint && devices.at(-1)) {
      devices.at(-1)!.mountpoints.push(mountpoint)
      return
    }
    if (!rawName) return
    const name = cleanName(rawName)
    devices.push({
      name,
      fstype: cell(line, columns, "FSTYPE"),
      label: cell(line, columns, "LABEL"),
      uuid: cell(line, columns, "UUID"),
      partlabel: cell(line, columns, "PARTLABEL"),
      partuuid: cell(line, columns, "PARTUUID"),
      path: cell(line, columns, "PATH") || `/dev/${name}`,
      links: linksFrom(
        cell(line, columns, "SYMLINKS") || cell(line, columns, "LINKS"),
      ),
      mountpoints: mountpoint ? [mountpoint] : [],
    })
  })

  return { devices, diagnostics: [] }
}

const parsePairs = (text: string): ParsedLsblk => ({
  devices: text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const pairs = Object.fromEntries(
        [...line.matchAll(/([A-Z0-9_%]+)="((?:\\"|[^"])*)"/g)].map((match) => [
          match[1],
          unquote(`"${match[2]}"`),
        ]),
      )
      const name = cleanName(pairs.NAME ?? "")
      return {
        name,
        fstype: pairs.FSTYPE ?? "",
        label: pairs.LABEL ?? "",
        uuid: pairs.UUID ?? "",
        partlabel: pairs.PARTLABEL ?? "",
        partuuid: pairs.PARTUUID ?? "",
        path: pairs.PATH ?? (name ? `/dev/${name}` : ""),
        links: linksFrom(pairs.SYMLINKS ?? pairs.LINKS ?? ""),
        mountpoints: [pairs.MOUNTPOINTS ?? pairs.MOUNTPOINT ?? ""].filter(
          Boolean,
        ),
      }
    })
    .filter((device) => device.name !== ""),
  diagnostics: [],
})

export const parseLsblk = (text: string): ParsedLsblk => {
  const trimmed = text.trim()
  if (!trimmed) return { devices: [], diagnostics: [] }
  return /(^|\n)[A-Z0-9_%]+="/.test(trimmed)
    ? parsePairs(trimmed)
    : parseTable(trimmed)
}

const sourceDeviceByLinkTarget = (
  spec: string,
  devices: LsblkDevice[],
  links: DeviceLink[],
): LsblkDevice | undefined => {
  const link = links.find((item) => sourceText(item.path) === spec)
  if (!link) return undefined
  return devices.find((device) =>
    deviceNames(device).some((name) => sourceText(name) === link.target),
  )
}

export const sourceDevice = (
  rawSpec: string,
  devices: LsblkDevice[],
  links: DeviceLink[] = [],
): LsblkDevice | undefined => {
  const spec = sourceText(rawSpec)
  const uuid =
    sourceValue(rawSpec, "UUID=") ?? sourceValue(rawSpec, "/dev/disk/by-uuid/")
  if (uuid) return devices.find((device) => device.uuid === uuid)

  const label =
    sourceValue(rawSpec, "LABEL=") ??
    sourceValue(rawSpec, "/dev/disk/by-label/")
  if (label) return devices.find((device) => device.label === label)

  const partuuid =
    sourceValue(rawSpec, "PARTUUID=") ??
    sourceValue(rawSpec, "/dev/disk/by-partuuid/")
  if (partuuid) return devices.find((device) => device.partuuid === partuuid)

  const partlabel =
    sourceValue(rawSpec, "PARTLABEL=") ??
    sourceValue(rawSpec, "/dev/disk/by-partlabel/")
  if (partlabel) return devices.find((device) => device.partlabel === partlabel)

  if (spec.startsWith("/dev/disk/")) {
    return (
      devices.find((device) =>
        deviceLinks(device).some((link) => sourceText(link) === spec),
      ) ?? sourceDeviceByLinkTarget(spec, devices, links)
    )
  }

  return spec.startsWith("/dev/")
    ? devices.find((device) =>
        deviceNames(device).some((name) => sourceText(name) === spec),
      )
    : undefined
}

const editDistance = (left: string, right: string): number => {
  const previous = [...right].map((_, index) => index + 1)
  previous.unshift(0)
  for (const [leftIndex, leftChar] of [...left].entries()) {
    const current = [leftIndex + 1]
    for (const [rightIndex, rightChar] of [...right].entries()) {
      current.push(
        Math.min(
          current[rightIndex] + 1,
          previous[rightIndex + 1] + 1,
          previous[rightIndex] + (leftChar === rightChar ? 0 : 1),
        ),
      )
    }
    previous.splice(0, previous.length, ...current)
  }
  return previous.at(-1) ?? 0
}

const nearestValue = (
  value: string,
  devices: LsblkDevice[],
  key: "uuid" | "partuuid",
): string | undefined =>
  devices
    .filter((device) => device[key])
    .map((device) => ({
      value: device[key],
      distance: editDistance(value.toLowerCase(), device[key].toLowerCase()),
    }))
    .sort((a, b) => a.distance - b.distance)[0]?.value

const sourceError = (spec: Field, devices: LsblkDevice[]): string => {
  if (spec.text.startsWith("UUID=")) {
    const uuid = spec.text.slice(5)
    const suggestion = nearestValue(uuid, devices, "uuid")
    return suggestion
      ? `fstab UUID ${uuid} not found in lsblk; did you mean UUID=${suggestion}?`
      : `fstab UUID ${uuid} not found in lsblk; copy UUID from lsblk -f`
  }
  if (spec.text.startsWith("PARTUUID=")) {
    const partuuid = spec.text.slice(9)
    const suggestion = nearestValue(partuuid, devices, "partuuid")
    return suggestion
      ? `fstab PARTUUID ${partuuid} not found in lsblk; did you mean PARTUUID=${suggestion}?`
      : `fstab PARTUUID ${partuuid} not found in lsblk; add PARTUUID to lsblk columns`
  }
  if (spec.text.startsWith("PARTLABEL=")) {
    return `fstab PARTLABEL ${decodeFstabEscapes(
      spec.text.slice(10),
    )} not found in lsblk; add PARTLABEL to lsblk columns`
  }
  if (spec.text.startsWith("/dev/disk/by-")) {
    return `fstab source ${spec.text} not found in lsblk; add matching /dev/disk/by-* links`
  }
  return `fstab source ${spec.text} not found in lsblk; use UUID=, LABEL=, PARTUUID=, PARTLABEL=, /dev/, or /dev/disk/by-*`
}

const canSkipSource = (spec: string, type: string): boolean =>
  spec === "none" ||
  spec === "tmpfs" ||
  (spec.includes(":") && !spec.startsWith("/dev/")) ||
  pseudoTypes.has(type) ||
  remoteTypes.has(type)

export const verifyFstabWithLsblk = (
  fstab: ParsedFstab,
  lsblk: ParsedLsblk,
  links: DeviceLink[] = [],
): Diagnostic[] => {
  if (lsblk.devices.length === 0) return lsblk.diagnostics

  const diagnostics: Diagnostic[] = []
  fstab.lines.forEach((line) => {
    if (line.kind !== "entry" || line.fields.length < 6) return

    const spec = line.fields[0]
    const mount = line.fields[1]
    const type = line.fields[2]
    const expectedType = type.text.toLowerCase()
    const device = sourceDevice(spec.text, lsblk.devices, links)

    if (!device && !canSkipSource(spec.text, expectedType)) {
      diagnostics.push(
        fstabDiagnostic(
          line.number,
          spec,
          "error",
          sourceError(spec, lsblk.devices),
        ),
      )
      return
    }
    if (!device) return

    if (
      expectedType !== "auto" &&
      device.fstype &&
      device.fstype.toLowerCase() !== expectedType
    ) {
      diagnostics.push(
        fstabDiagnostic(
          line.number,
          type,
          "error",
          `fstab ${type.text} ≠ lsblk ${device.fstype}; set fstab type to ${device.fstype} or change the device filesystem`,
        ),
      )
    }

    const mountpoints = device.mountpoints.filter((item) => item !== "[SWAP]")
    if (
      mountpoints.length &&
      mount.text !== "none" &&
      !mountpoints.includes(mount.text)
    ) {
      diagnostics.push(
        fstabDiagnostic(
          line.number,
          mount,
          "warn",
          `fstab mount ${mount.text} not in lsblk (${mountpoints.join(
            ",",
          )}); set fstab mountpoint to an lsblk path or mount the device there`,
        ),
      )
    }
  })

  return [...lsblk.diagnostics, ...diagnostics]
}
