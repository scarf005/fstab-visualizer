export type DeviceLink = {
  path: string
  target: string
}

export const devicePath = (value: string): string => {
  const trimmed = value.trim().replace(/^['"]|['"]$/g, "")
  if (!trimmed) return ""
  if (trimmed.startsWith("/dev/")) return trimmed
  if (trimmed.startsWith("disk/")) return `/dev/${trimmed}`
  const name = trimmed.replace(/^(?:\.\.\/)+/, "").replace(/^\/+/, "")
  return `/dev/${name}`
}

export const parseDeviceLinks = (text: string): DeviceLink[] =>
  text.split(/\r?\n/).flatMap((line) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("->")) {
      return []
    }
    const [left, right] = trimmed.split(/\s+->\s+/, 2)
    const path = devicePath(left.trim().split(/\s+/).at(-1) ?? "")
    const target = devicePath(right.trim().split(/\s+/)[0] ?? "")
    return path && target ? [{ path, target }] : []
  })
