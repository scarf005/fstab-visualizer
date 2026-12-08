import "./App.css"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import {
  explainFieldAt,
  fieldLabel,
  parseFstab,
  prettifyFstab,
} from "./fstab.ts"
import type { Diagnostic, Field, ParsedLine } from "./fstab.ts"
import { convertFstabSources, hasConversionTarget } from "./convert.ts"
import type { ConversionTarget } from "./convert.ts"
import { parseDeviceLinks } from "./device-links.ts"
import type { DeviceLink } from "./device-links.ts"
import { parseLsblk, verifyFstabWithLsblk } from "./lsblk.ts"

type Theme = "black" | "white"

const repoUrl = "https://github.com/scarf005/fstab-visualizer"

type Hover = {
  x: number
  y: number
  text: string
}

type HoverHandler = (
  text: string,
  uuid?: string,
  mountpoint?: string,
  source?: string,
  key?: string,
) => (event: MouseEvent) => void

type LsblkColumn = {
  name: string
  start: number
  end: number
}

type ErrorLink = {
  from: string
  to: string
  x1: number
  y1: number
  x2: number
  y2: number
}

type LinkedIssue = {
  id: string
  fstabKey: string
  lsblkKey: string
  message: string
}

type LsblkRow = {
  name: string
  fstype: string
  label: string
  uuid: string
  partlabel: string
  partuuid: string
  path: string
  links: string[]
  lineIndex: number
  fstypeStart: number
  fstypeEnd: number
  uuidStart: number
  uuidEnd: number
  partuuidStart: number
  partuuidEnd: number
}

type SelectionDrag = {
  textarea: HTMLTextAreaElement
  text: () => string
  anchor: number
}

const initial = `# /etc/fstab
/dev/disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part1 /     ext4  defaults,noatime                0 1
UUID=fb2d2f54-b8c1-4f2a-baba-d8a4bb3a4fd0                  /home ext4  defaults                        0 2
tmpfs                                                       /tmp  tmpfs rw,nosuid,nodev,noexec,relatime 0 0
server:/export                                              /mnt  nfs4  noauto,x-systemd.automount      0 0`

const initialLsblk = `NAME    FSTYPE LABEL UUID                                 PARTUUID PATH      MOUNTPOINTS
sda
├─sda1  ext4   root  8f3b1d0c-0c7d-4b0e-9a2a-1d64bdfd6f01 rootpart /dev/sda1 /
└─sda2  ext4   home  fb2d2f54-b8c1-4f2a-baba-d8a4bb3a4fd0 homepart /dev/sda2 /home`

const initialLinks = `/dev/disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part1 -> ../../sda1
/dev/disk/by-path/pci-0000:00:04.0-scsi-0:0:0:0-part2 -> ../../sda2
/dev/disk/by-id/scsi-0QEMU_QEMU_HARDDISK_drive0-part1 -> ../../sda1
/dev/disk/by-id/scsi-0QEMU_QEMU_HARDDISK_drive0-part2 -> ../../sda2`

const fieldTitle = (field: Field, column = field.start) =>
  `${fieldLabel(field.name)}: ${explainFieldAt(field, column)}`

const tokenClass = (field: Field, extra = false) =>
  `tok ${extra ? "extra" : field.name}`

const renderTail = (tail: string) => {
  const match = tail.match(/^(\s+)(#.*)$/)
  return match ? [match[1], <span class="comment">{match[2]}</span>] : [tail]
}

const fieldUuid = (field: Field): string | undefined =>
  field.name === "spec" && field.text.startsWith("UUID=")
    ? field.text.slice(5)
    : field.name === "spec" && field.text.startsWith("/dev/disk/by-uuid/")
      ? field.text.slice(18)
      : undefined

const fieldMountpoint = (field: Field): string | undefined =>
  field.name === "file" && field.text.startsWith("/") ? field.text : undefined

const fieldSource = (field: Field): string | undefined =>
  field.name === "spec" &&
  (field.text.startsWith("/dev/") || field.text.includes("="))
    ? field.text
    : undefined

const renderOptionFields = (
  lineNumber: number,
  lineOffset: number,
  field: Field,
  showHover: HoverHandler,
  activeKey: string | null,
  errorKeys: Set<string>,
) => {
  let cursor = 0
  return field.text.split(",").flatMap((option, index) => {
    const start = cursor
    const end = start + option.length
    cursor += option.length + 1
    const text = fieldTitle(field, field.start + start)
    const key = `fstab:${lineNumber}:${field.start}:${start}`
    return [
      index ? "," : "",
      <span
        class={`mntops${activeKey === key ? " active" : ""}${
          errorKeys.has(key) ? " linked-error" : ""
        }`}
        data-hover="1"
        data-key={key}
        data-start={lineOffset + field.start + start}
        data-end={lineOffset + field.start + end}
        onMouseMove={showHover(text, undefined, undefined, undefined, key)}
      >
        {option}
      </span>,
    ]
  })
}

const renderField = (
  lineNumber: number,
  lineOffset: number,
  field: Field,
  extra: boolean,
  showHover: HoverHandler,
  activeUuid: string | null,
  activeMountpoint: string | null,
  activeSource: string | null,
  activeKey: string | null,
  errorKeys: Set<string>,
) => {
  if (field.name === "mntops" && !extra) {
    return renderOptionFields(
      lineNumber,
      lineOffset,
      field,
      showHover,
      activeKey,
      errorKeys,
    )
  }

  const text = extra ? `extra: ${field.text}` : fieldTitle(field)
  const uuid = fieldUuid(field)
  const mountpoint = fieldMountpoint(field)
  const source = fieldSource(field)
  const key = `fstab:${lineNumber}:${field.start}:${field.end}`
  const active =
    (uuid && activeUuid === uuid) ||
    (mountpoint && activeMountpoint === mountpoint) ||
    (source && activeSource === source) ||
    activeKey === key
      ? " active"
      : ""
  return (
    <span
      class={`${tokenClass(field, extra)}${active}${
        errorKeys.has(key) ? " linked-error" : ""
      }`}
      data-hover="1"
      data-key={key}
      data-start={lineOffset + field.start}
      data-end={lineOffset + field.end}
      onMouseMove={showHover(text, uuid, mountpoint, source, key)}
    >
      {field.text}
    </span>
  )
}

const renderFields = (
  line: ParsedLine,
  lineOffset: number,
  showHover: HoverHandler,
  activeUuid: string | null,
  activeMountpoint: string | null,
  activeSource: string | null,
  activeKey: string | null,
  errorKeys: Set<string>,
) => {
  const tokens = [
    ...line.fields.map((field) => ({ field, extra: false })),
    ...line.extra.map((field) => ({ field, extra: true })),
  ]
  let cursor = 0
  return tokens
    .flatMap(({ field, extra }) => {
      const before = line.raw.slice(cursor, field.start)
      cursor = field.end
      return [
        before,
        renderField(
          line.number,
          lineOffset,
          field,
          extra,
          showHover,
          activeUuid,
          activeMountpoint,
          activeSource,
          activeKey,
          errorKeys,
        ),
      ]
    })
    .concat(renderTail(line.raw.slice(cursor)))
}

const lineClass = (line: ParsedLine, diagnostics: Diagnostic[]) =>
  diagnostics.some(
    (item) => item.line === line.number && item.severity === "error",
  )
    ? "line bad"
    : diagnostics.some((item) => item.line === line.number)
      ? "line warn"
      : "line"

const charWidth = (textarea: HTMLTextAreaElement) => {
  const style = getComputedStyle(textarea)
  const canvas = document.createElement("canvas")
  const context = canvas.getContext("2d")
  if (!context) return 8
  context.font = `${style.fontStyle} ${style.fontVariant} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  return context.measureText("M").width
}

const textOffsetAt = (
  textarea: HTMLTextAreaElement,
  event: MouseEvent,
  text: string,
): number => {
  const style = getComputedStyle(textarea)
  const rect = textarea.getBoundingClientRect()
  const left = parseFloat(style.paddingLeft)
  const top = parseFloat(style.paddingTop)
  const lineHeight = parseFloat(style.lineHeight)
  const lineIndex = Math.max(
    0,
    Math.floor(
      (event.clientY - rect.top - top + textarea.scrollTop) / lineHeight,
    ),
  )
  const column = Math.max(
    0,
    Math.floor(
      (event.clientX - rect.left - left + textarea.scrollLeft) /
        charWidth(textarea),
    ),
  )
  const lines = text.split("\n")
  const before = lines
    .slice(0, lineIndex)
    .reduce((sum, line) => sum + line.length + 1, 0)
  return Math.min(
    text.length,
    before + Math.min(column, lines[lineIndex]?.length ?? 0),
  )
}

const diagnosticText = (item: Diagnostic) =>
  item.line ? `L${item.line}:${item.column} ${item.message}` : item.message

const lineOffsets = (text: string): number[] => {
  const offsets = [0]
  text
    .split("\n")
    .slice(0, -1)
    .forEach((line) => {
      offsets.push(offsets.at(-1)! + line.length + 1)
    })
  return offsets
}

const tokenOffset = (event: MouseEvent, fallback: () => number): number => {
  const target = event.target
  const token =
    target instanceof Element
      ? target.closest<HTMLElement>("[data-start][data-end]")
      : null
  if (!token) return fallback()
  const start = Number(token.dataset.start)
  const end = Number(token.dataset.end)
  const width = token.getBoundingClientRect().width / Math.max(1, end - start)
  const column = Math.floor(
    (event.clientX - token.getBoundingClientRect().left) / width,
  )
  return Math.max(start, Math.min(end, start + column))
}

const lsblkColumns = (text: string): LsblkColumn[] => {
  const header = text.split(/\r?\n/)[0] ?? ""
  const columns = [...header.matchAll(/\S+/g)].map((match) => ({
    name: match[0],
    start: match.index ?? 0,
  }))
  return columns.map((column, index) => ({
    ...column,
    end: columns[index + 1]?.start ?? Number.POSITIVE_INFINITY,
  }))
}

const lsblkCell = (line: string, columns: LsblkColumn[], name: string) => {
  const column = columns.find((item) => item.name === name)
  if (!column) return { text: "", start: 0, end: 0 }
  const end = Math.min(column.end, line.length)
  return {
    text: line.slice(column.start, end).trim(),
    start: column.start,
    end,
  }
}

const splitLinks = (value: string): string[] =>
  value
    .split(/\s+/)
    .filter(Boolean)
    .map((item) => (item.startsWith("/dev/") ? item : `/dev/${item}`))

const lsblkRows = (text: string, columns: LsblkColumn[]): LsblkRow[] =>
  text
    .split("\n")
    .slice(1)
    .map((line, index) => {
      const fstype = lsblkCell(line, columns, "FSTYPE")
      const uuid = lsblkCell(line, columns, "UUID")
      const partuuid = lsblkCell(line, columns, "PARTUUID")
      const name = cleanDeviceName(lsblkCell(line, columns, "NAME").text)
      return {
        name,
        fstype: fstype.text,
        label: lsblkCell(line, columns, "LABEL").text,
        uuid: uuid.text,
        partlabel: lsblkCell(line, columns, "PARTLABEL").text,
        partuuid: partuuid.text,
        path:
          lsblkCell(line, columns, "PATH").text || (name ? `/dev/${name}` : ""),
        links: splitLinks(
          lsblkCell(line, columns, "SYMLINKS").text ||
            lsblkCell(line, columns, "LINKS").text,
        ),
        lineIndex: index + 1,
        fstypeStart: fstype.start,
        fstypeEnd: fstype.end,
        uuidStart: uuid.start,
        uuidEnd: uuid.end,
        partuuidStart: partuuid.start,
        partuuidEnd: partuuid.end,
      }
    })
    .filter((row) => row.name)

const cleanDeviceName = (value: string) =>
  value.trim().replace(/^[^A-Za-z0-9/]+/, "")

const decodeFstabValue = (value: string): string =>
  value
    .replace(/\\([0-7]{3})/g, (_, octal) =>
      String.fromCharCode(parseInt(octal, 8)),
    )
    .replace(/\\x([0-9A-Fa-f]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    )

const rowNames = (row: LsblkRow): string[] =>
  [row.name, `/dev/${row.name}`, row.path].filter(Boolean)

const rowLinks = (row: LsblkRow): string[] => [
  ...row.links,
  ...(row.uuid ? [`/dev/disk/by-uuid/${row.uuid}`] : []),
  ...(row.label ? [`/dev/disk/by-label/${row.label}`] : []),
  ...(row.partuuid ? [`/dev/disk/by-partuuid/${row.partuuid}`] : []),
  ...(row.partlabel ? [`/dev/disk/by-partlabel/${row.partlabel}`] : []),
]

const sourceRowFromLink = (
  spec: string,
  rows: LsblkRow[],
  links: DeviceLink[],
): LsblkRow | undefined => {
  const link = links.find((item) => decodeFstabValue(item.path) === spec)
  if (!link) return undefined
  return rows.find((row) => rowNames(row).includes(link.target))
}

const sourceRow = (
  rawSpec: string,
  rows: LsblkRow[],
  links: DeviceLink[] = [],
): LsblkRow | undefined => {
  const spec = decodeFstabValue(rawSpec)
  const value = (prefix: string) =>
    rawSpec.startsWith(prefix)
      ? decodeFstabValue(rawSpec.slice(prefix.length))
      : ""
  const uuid = value("UUID=") || value("/dev/disk/by-uuid/")
  if (uuid) return rows.find((row) => row.uuid === uuid)
  const label = value("LABEL=") || value("/dev/disk/by-label/")
  if (label) return rows.find((row) => row.label === label)
  const partuuid = value("PARTUUID=") || value("/dev/disk/by-partuuid/")
  if (partuuid) return rows.find((row) => row.partuuid === partuuid)
  const partlabel = value("PARTLABEL=") || value("/dev/disk/by-partlabel/")
  if (partlabel) return rows.find((row) => row.partlabel === partlabel)
  if (spec.startsWith("/dev/disk/")) {
    return (
      rows.find((row) =>
        rowLinks(row).some((link) => decodeFstabValue(link) === spec),
      ) ?? sourceRowFromLink(spec, rows, links)
    )
  }
  return spec.startsWith("/dev/")
    ? rows.find((row) => rowNames(row).includes(spec))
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

const nearestRow = (
  value: string,
  rows: LsblkRow[],
  key: "uuid" | "partuuid",
): LsblkRow | undefined =>
  rows
    .filter((row) => row[key])
    .map((row) => ({
      row,
      distance: editDistance(value.toLowerCase(), row[key].toLowerCase()),
    }))
    .sort((a, b) => a.distance - b.distance)[0]?.row

const fsMismatches = (
  lines: ParsedLine[],
  rows: LsblkRow[],
  links: DeviceLink[],
): LinkedIssue[] =>
  lines.flatMap((line) => {
    if (line.kind !== "entry" || line.fields.length < 3) return []
    const spec = line.fields[0].text
    const fstype = line.fields[2]
    const expected = fstype.text.toLowerCase()
    const row = sourceRow(spec, rows, links)
    if (!row || expected === "auto" || !row.fstype) return []
    if (row.fstype.toLowerCase() === expected) return []
    const fstabKey = `fstab:${line.number}:${fstype.start}:${fstype.end}`
    const lsblkKey = `lsblk:${row.lineIndex}:FSTYPE:${row.fstypeStart}`
    return [
      {
        id: `${fstabKey}:${lsblkKey}`,
        fstabKey,
        lsblkKey,
        message: `fstab ${fstype.text} ≠ lsblk ${row.fstype}; set fstab type to ${row.fstype} or change the device filesystem`,
      },
    ]
  })

const idMismatches = (lines: ParsedLine[], rows: LsblkRow[]): LinkedIssue[] =>
  lines.flatMap((line) => {
    if (line.kind !== "entry" || line.fields.length < 1) return []
    const spec = line.fields[0]
    const isUuid = spec.text.startsWith("UUID=")
    const isPartuuid = spec.text.startsWith("PARTUUID=")
    if (!isUuid && !isPartuuid) return []
    const value = spec.text.slice(isUuid ? 5 : 9)
    const key = isUuid ? "uuid" : "partuuid"
    const column = isUuid ? "UUID" : "PARTUUID"
    if (rows.some((row) => row[key] === value)) return []
    const row = nearestRow(value, rows, key)
    if (!row) return []
    const fstabKey = `fstab:${line.number}:${spec.start}:${spec.end}`
    const start = isUuid ? row.uuidStart : row.partuuidStart
    const lsblkKey = `lsblk:${row.lineIndex}:${column}:${start}`
    return [
      {
        id: `${fstabKey}:${lsblkKey}`,
        fstabKey,
        lsblkKey,
        message: `fstab ${column} ${value} not found in lsblk; did you mean ${column}=${
          row[key]
        }?`,
      },
    ]
  })

const lsblkMountpoint = (column: string, value: string): string | undefined =>
  (column === "MOUNTPOINT" || column === "MOUNTPOINTS") && value.startsWith("/")
    ? value
    : undefined

const lsblkSource = (column: string, value: string): string | undefined =>
  column === "UUID"
    ? `UUID=${value}`
    : column === "LABEL"
      ? `LABEL=${value}`
      : column === "PARTUUID"
        ? `PARTUUID=${value}`
        : column === "PARTLABEL"
          ? `PARTLABEL=${value}`
          : column === "PATH" || column === "SYMLINKS" || column === "LINKS"
            ? value
            : undefined

const lsblkClass = (
  column: string,
  value: string,
  activeUuid: string | null,
  activeMountpoint: string | null,
  activeSource: string | null,
  activeKey: string | null,
  key: string,
) => {
  const columnKey = column.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  const mountpoint = lsblkMountpoint(column, value)
  const source = lsblkSource(column, value)
  return [
    "lsblk-token",
    `lsblk-${columnKey}`,
    (column === "UUID" && value === activeUuid) ||
    (mountpoint && activeMountpoint === mountpoint) ||
    (source && activeSource === source) ||
    activeKey === key
      ? "active"
      : "",
  ]
    .filter(Boolean)
    .join(" ")
}

const lsblkColumnHelp = (column: string): string => {
  if (column === "NAME") {
    return "NAME: block device name/tree; use as /dev/<name> in fstab"
  }
  if (column === "FSTYPE") {
    return "FSTYPE: on-disk filesystem type; should match fstab field 3"
  }
  if (column === "FSVER") return "FSVER: filesystem version reported by blkid"
  if (column === "LABEL") {
    return "LABEL: filesystem label; use as LABEL=<label> in fstab"
  }
  if (column === "UUID") {
    return "UUID: filesystem UUID; use as UUID=<uuid> in fstab"
  }
  if (column === "PARTUUID") {
    return "PARTUUID: partition UUID; use as PARTUUID=<partuuid> in fstab"
  }
  if (column === "PARTLABEL") {
    return "PARTLABEL: partition label; use as PARTLABEL=<label> in fstab"
  }
  if (column === "PATH") {
    return "PATH: kernel device path; use as /dev/<name> in fstab"
  }
  if (column === "SYMLINKS" || column === "LINKS") {
    return `${column}: /dev/disk/by-* aliases; use stable by-id or by-path entries in fstab`
  }
  if (column === "TYPE") return "TYPE: lsblk device kind"
  if (column === "SIZE") return "SIZE: block device size"
  if (column === "MODEL") return "MODEL: device model"
  if (column === "SERIAL") return "SERIAL: device serial"
  if (column === "WWN") {
    return "WWN: world wide name; useful for stable by-id links"
  }
  if (column === "FSAVAIL") {
    return "FSAVAIL: free space available to an unprivileged user"
  }
  if (column === "FSUSE%") return "FSUSE%: filesystem usage percentage"
  if (column === "MOUNTPOINT") return "MOUNTPOINT: current single mount path"
  if (column === "MOUNTPOINTS") {
    return "MOUNTPOINTS: current mount paths; compare with fstab field 2"
  }
  return `${column}: lsblk -f column`
}

const lsblkHelp = (column: string, value: string): string => {
  if (value === "") return `${column}: empty`
  if (column === "NAME") {
    const name = cleanDeviceName(value)
    return name ? `device ${name}; disk or partition` : "device tree"
  }
  if (column === "FSTYPE") {
    return `filesystem type ${value}; should match fstab field 3`
  }
  if (column === "FSVER") return `filesystem version ${value}`
  if (column === "LABEL") {
    return `filesystem label ${value}; fstab source LABEL=${value}`
  }
  if (column === "UUID") {
    return `filesystem UUID ${value}; fstab source UUID=${value}`
  }
  if (column === "PARTUUID") {
    return `partition UUID ${value}; fstab source PARTUUID=${value}`
  }
  if (column === "PARTLABEL") {
    return `partition label ${value}; fstab source PARTLABEL=${value}`
  }
  if (column === "PATH") return `device path ${value}; fstab source ${value}`
  if (column === "SYMLINKS" || column === "LINKS") {
    return `device aliases ${value}; use /dev/disk/by-id or /dev/disk/by-path in fstab`
  }
  if (column === "TYPE") return `device type ${value}`
  if (column === "SIZE") return `device size ${value}`
  if (column === "MODEL") return `device model ${value}`
  if (column === "SERIAL") return `device serial ${value}`
  if (column === "WWN") return `world wide name ${value}`
  if (column === "FSAVAIL") return `available space ${value}`
  if (column === "FSUSE%") return `used space ${value}`
  if (column === "MOUNTPOINT" || column === "MOUNTPOINTS") {
    return value === "[SWAP]"
      ? "active swap"
      : `mounted at ${value}; should match fstab field 2`
  }
  return `${column}: ${value}`
}

const renderLsblkFallback = (
  line: string,
  lineIndex: number,
  lineOffset: number,
  uuids: Set<string>,
  activeUuid: string | null,
  activeKey: string | null,
  showHover: HoverHandler,
) => {
  const matches = [...line.matchAll(/[0-9A-Fa-f]{4,}(?:-[0-9A-Fa-f]{4,})+/g)]
  let cursor = 0
  return matches
    .flatMap((match) => {
      const uuid = match[0]
      const start = match.index ?? 0
      const before = line.slice(cursor, start)
      cursor = start + uuid.length
      const key = `lsblk:fallback:${lineIndex}:${start}`
      return uuids.has(uuid)
        ? [
            before,
            <span
              class={`lsblk-token lsblk-uuid${
                activeUuid === uuid || activeKey === key ? " active" : ""
              }`}
              data-hover="1"
              data-key={key}
              data-start={lineOffset + start}
              data-end={lineOffset + start + uuid.length}
              onMouseMove={showHover(
                `block device UUID ${uuid}`,
                uuid,
                undefined,
                `UUID=${uuid}`,
                key,
              )}
            >
              {uuid}
            </span>,
          ]
        : [line.slice(start, cursor)]
    })
    .concat(line.slice(cursor))
}

const renderLsblkLine = (
  line: string,
  lineIndex: number,
  lineOffset: number,
  columns: LsblkColumn[],
  uuids: Set<string>,
  activeUuid: string | null,
  activeMountpoint: string | null,
  activeSource: string | null,
  activeKey: string | null,
  errorKeys: Set<string>,
  showHover: HoverHandler,
) => {
  if (!columns.length) {
    return renderLsblkFallback(
      line,
      lineIndex,
      lineOffset,
      uuids,
      activeUuid,
      activeKey,
      showHover,
    )
  }

  let cursor = 0
  return columns
    .flatMap((column) => {
      if (column.start >= line.length) return []
      const start = Math.max(cursor, column.start)
      const end = Math.min(column.end, line.length)
      const before = line.slice(cursor, start)
      const raw = line.slice(start, end)
      const value = raw.trim()
      cursor = end
      if (!raw) return [before]

      const uuid =
        column.name === "UUID" && uuids.has(value) ? value : undefined
      const mountpoint = lsblkMountpoint(column.name, value)
      const source = lsblkSource(column.name, value)
      const key = `lsblk:${lineIndex}:${column.name}:${start}`
      const help =
        lineIndex === 0
          ? lsblkColumnHelp(column.name)
          : lsblkHelp(column.name, value)
      return [
        before,
        <span
          class={`${lsblkClass(
            column.name,
            value,
            activeUuid,
            activeMountpoint,
            activeSource,
            activeKey,
            key,
          )}${errorKeys.has(key) ? " linked-error" : ""}`}
          data-hover="1"
          data-key={key}
          data-start={lineOffset + start}
          data-end={lineOffset + end}
          onMouseMove={showHover(help, uuid, mountpoint, source, key)}
        >
          {raw}
        </span>,
      ]
    })
    .concat(line.slice(cursor))
}

const defaultTheme = (): Theme =>
  globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "black"
    : "white"

function App() {
  let mirror!: HTMLPreElement
  let textarea!: HTMLTextAreaElement
  let lsblkMirror!: HTMLPreElement
  let lsblkTextarea!: HTMLTextAreaElement
  let selectionDrag: SelectionDrag | null = null
  const [text, setText] = createSignal(initial)
  const [lsblkText, setLsblkText] = createSignal(initialLsblk)
  const [linksText, setLinksText] = createSignal(initialLinks)
  const [theme, setTheme] = createSignal<Theme>(defaultTheme())
  const [hover, setHover] = createSignal<Hover | null>(null)
  const [activeUuid, setActiveUuid] = createSignal<string | null>(null)
  const [activeMountpoint, setActiveMountpoint] = createSignal<string | null>(
    null,
  )
  const [activeSource, setActiveSource] = createSignal<string | null>(null)
  const [activeKey, setActiveKey] = createSignal<string | null>(null)
  const parsed = createMemo(() => parseFstab(text()))
  const lsblk = createMemo(() => parseLsblk(lsblkText()))
  const deviceLinks = createMemo(() => parseDeviceLinks(linksText()))
  const diagnostics = createMemo(() => [
    ...parsed().diagnostics,
    ...verifyFstabWithLsblk(parsed(), lsblk(), deviceLinks()),
  ])
  const errors = createMemo(
    () => diagnostics().filter((item) => item.severity === "error").length,
  )
  const warnings = createMemo(
    () => diagnostics().filter((item) => item.severity === "warn").length,
  )
  const status = createMemo(() =>
    errors() || warnings() ? `${errors()} error, ${warnings()} warn` : "ok",
  )
  const lsblkUuids = createMemo(
    () =>
      new Set(
        lsblk()
          .devices.map((device) => device.uuid)
          .filter(Boolean),
      ),
  )
  const fstabOffsets = createMemo(() => lineOffsets(text()))
  const lsblkOffsets = createMemo(() => lineOffsets(lsblkText()))
  const columns = createMemo(() => lsblkColumns(lsblkText()))
  const rows = createMemo(() => lsblkRows(lsblkText(), columns()))
  const linkedIssues = createMemo(() => [
    ...fsMismatches(parsed().lines, rows(), deviceLinks()),
    ...idMismatches(parsed().lines, rows()),
  ])
  const errorKeys = createMemo(
    () =>
      new Set(linkedIssues().flatMap((item) => [item.fstabKey, item.lsblkKey])),
  )
  const [links, setLinks] = createSignal<ErrorLink[]>([])
  const updateErrorLinks = () => {
    requestAnimationFrame(() => {
      setLinks(
        linkedIssues().flatMap((item) => {
          const from = document.querySelector<HTMLElement>(
            `[data-key="${item.fstabKey}"]`,
          )
          const to = document.querySelector<HTMLElement>(
            `[data-key="${item.lsblkKey}"]`,
          )
          if (!from || !to) return []
          const a = from.getBoundingClientRect()
          const b = to.getBoundingClientRect()
          return [
            {
              from: item.fstabKey,
              to: item.lsblkKey,
              x1: a.right,
              y1: a.top + a.height / 2,
              x2: b.left,
              y2: b.top + b.height / 2,
            },
          ]
        }),
      )
    })
  }
  createEffect(() => {
    linkedIssues()
    text()
    lsblkText()
    linksText()
    updateErrorLinks()
  })
  const canConvert = (target: ConversionTarget) =>
    hasConversionTarget({
      devices: lsblk().devices,
      links: deviceLinks(),
      target,
    })
  const convertSources = (target: ConversionTarget) =>
    setText(
      prettifyFstab(
        convertFstabSources({
          text: text(),
          devices: lsblk().devices,
          links: deviceLinks(),
          target,
        }),
      ),
    )
  const showHover: HoverHandler =
    (value, uuid, mountpoint, source, key) => (event) => {
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
      setHover({
        x: Math.max(4, Math.min(rect.left, globalThis.innerWidth - 430)),
        y: rect.top > 40 ? rect.top - 28 : rect.bottom + 6,
        text: value,
      })
      setActiveUuid(uuid ?? null)
      setActiveMountpoint(mountpoint ?? null)
      setActiveSource(source ?? null)
      setActiveKey(key ?? null)
    }
  const hideHover = () => {
    setHover(null)
    setActiveUuid(null)
    setActiveMountpoint(null)
    setActiveSource(null)
    setActiveKey(null)
  }
  const hideHoverOnBlank = (event: MouseEvent) => {
    const target = event.target
    if (target instanceof Element && target.closest("[data-hover]")) return
    hideHover()
  }
  const setSelection = (
    target: HTMLTextAreaElement,
    anchor: number,
    offset: number,
  ) =>
    target.setSelectionRange(Math.min(anchor, offset), Math.max(anchor, offset))
  const dragSelection = (event: MouseEvent) => {
    if (!selectionDrag) return
    event.preventDefault()
    setSelection(
      selectionDrag.textarea,
      selectionDrag.anchor,
      textOffsetAt(selectionDrag.textarea, event, selectionDrag.text()),
    )
  }
  const stopSelectionDrag = () => {
    globalThis.removeEventListener("mousemove", dragSelection)
    selectionDrag = null
  }
  const startSelectionDrag = (
    target: HTMLTextAreaElement,
    value: () => string,
    event: MouseEvent,
  ) => {
    event.preventDefault()
    const offset = tokenOffset(event, () =>
      textOffsetAt(target, event, value()),
    )
    target.focus()
    target.setSelectionRange(offset, offset)
    selectionDrag = { textarea: target, text: value, anchor: offset }
    globalThis.addEventListener("mousemove", dragSelection)
    globalThis.addEventListener("mouseup", stopSelectionDrag, { once: true })
  }
  const focusEditor = (event: MouseEvent) =>
    startSelectionDrag(textarea, text, event)
  const focusLsblk = (event: MouseEvent) =>
    startSelectionDrag(lsblkTextarea, lsblkText, event)

  return (
    <main data-theme={theme()}>
      <header>
        <h1>fstab</h1>
        <select
          aria-label="theme"
          value={theme()}
          onInput={(event) => setTheme(event.currentTarget.value as Theme)}
        >
          <option value="black">black</option>
          <option value="white">white</option>
        </select>
        <button type="button" onClick={() => setText(prettifyFstab(text()))}>
          prettify
        </button>
        <button
          type="button"
          disabled={!canConvert("by-path")}
          onClick={() => convertSources("by-path")}
        >
          by-path
        </button>
        <button
          type="button"
          disabled={!canConvert("by-id")}
          onClick={() => convertSources("by-id")}
        >
          by-id
        </button>
        <button
          type="button"
          disabled={!canConvert("by-uuid")}
          onClick={() => convertSources("by-uuid")}
        >
          by-uuid
        </button>
        <strong class={errors() ? "bad" : warnings() ? "warn" : "ok"}>
          {status()}
        </strong>
        <a
          class="repo-link"
          href={repoUrl}
          target="_blank"
          rel="noreferrer"
          aria-label="GitHub repository"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path
              fill="currentColor"
              d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
            />
          </svg>
        </a>
      </header>

      <section class="editor" onMouseLeave={hideHover}>
        <pre
          ref={mirror}
          class="highlight"
          aria-hidden="true"
          onMouseDown={focusEditor}
          onMouseMove={hideHoverOnBlank}
          onMouseLeave={hideHover}
          onScroll={(event) => {
            textarea.scrollTop = event.currentTarget.scrollTop
            textarea.scrollLeft = event.currentTarget.scrollLeft
            updateErrorLinks()
          }}
        >
          <code>
            <For each={parsed().lines}>
              {(line) => (
                <div class={lineClass(line, diagnostics())}>
                  <Show
                    when={line.kind === "entry"}
                    fallback={<span class={line.kind}>{line.raw || " "}</span>}
                  >
                    {renderFields(
                      line,
                      fstabOffsets()[line.number - 1] ?? 0,
                      showHover,
                      activeUuid(),
                      activeMountpoint(),
                      activeSource(),
                      activeKey(),
                      errorKeys(),
                    )}
                  </Show>
                </div>
              )}
            </For>
          </code>
        </pre>
        <textarea
          ref={textarea}
          aria-label="fstab"
          spellcheck={false}
          value={text()}
          onInput={(event) => setText(event.currentTarget.value)}
          onScroll={(event) => {
            mirror.scrollTop = event.currentTarget.scrollTop
            mirror.scrollLeft = event.currentTarget.scrollLeft
            updateErrorLinks()
          }}
        />
      </section>

      <section class="lsblk" onMouseLeave={hideHover}>
        <label for="lsblk">lsblk -f</label>
        <div class="lsblk-editor">
          <pre
            ref={lsblkMirror}
            class="lsblk-view"
            aria-hidden="true"
            onMouseDown={focusLsblk}
            onMouseMove={hideHoverOnBlank}
            onMouseLeave={hideHover}
            onScroll={(event) => {
              lsblkTextarea.scrollTop = event.currentTarget.scrollTop
              lsblkTextarea.scrollLeft = event.currentTarget.scrollLeft
              updateErrorLinks()
            }}
          >
            <code>
              <For each={lsblkText().split("\n")}>
                {(line, index) => (
                  <div class="line">
                    {renderLsblkLine(
                      line,
                      index(),
                      lsblkOffsets()[index()] ?? 0,
                      columns(),
                      lsblkUuids(),
                      activeUuid(),
                      activeMountpoint(),
                      activeSource(),
                      activeKey(),
                      errorKeys(),
                      showHover,
                    )}
                  </div>
                )}
              </For>
            </code>
          </pre>
          <textarea
            ref={lsblkTextarea}
            id="lsblk"
            aria-label="lsblk -f"
            spellcheck={false}
            value={lsblkText()}
            onInput={(event) => setLsblkText(event.currentTarget.value)}
            onScroll={(event) => {
              lsblkMirror.scrollTop = event.currentTarget.scrollTop
              lsblkMirror.scrollLeft = event.currentTarget.scrollLeft
              updateErrorLinks()
            }}
          />
        </div>
      </section>

      <section class="device-links">
        <label for="device-links">/dev/disk links</label>
        <textarea
          id="device-links"
          aria-label="/dev/disk links"
          spellcheck={false}
          value={linksText()}
          onInput={(event) => setLinksText(event.currentTarget.value)}
          onScroll={updateErrorLinks}
        />
      </section>

      <Show when={diagnostics().length}>
        <ul>
          <For each={diagnostics()}>
            {(item) => <li class={item.severity}>{diagnosticText(item)}</li>}
          </For>
        </ul>
      </Show>

      <svg class="error-links" aria-hidden="true">
        <For each={links()}>
          {(link) => (
            <line x1={link.x1} y1={link.y1} x2={link.x2} y2={link.y2} />
          )}
        </For>
      </svg>

      <Show when={hover()}>
        {(item) => (
          <output
            class="tip"
            style={{ left: `${item().x}px`, top: `${item().y}px` }}
          >
            {item().text}
          </output>
        )}
      </Show>
    </main>
  )
}

export default App
