# Fstab Visualizer

![](./thumbnail.png)

because I'm eternally confused with `/etc/fstab`

URL: <https://scarf005.github.io/fstab-visualizer/>

## Running

Requires Node.js and pnpm.

Start a dev server:

```sh
$ pnpm install
$ pnpm dev
```

Optional device identity input:

```sh
$ lsblk -f -o NAME,FSTYPE,LABEL,UUID,PARTLABEL,PARTUUID,PATH,MOUNTPOINTS
$ find /dev/disk -type l -printf '%p -> %l\n'
```

## Deploy

Build production assets:

```sh
$ pnpm build
```
