# Fstab Visualizer

![](./thumbnail.png)

because I'm eternally confused with `/etc/fstab`

URL: <https://scarf005.github.io/fstab-visualizer/>

## Running

You need to have Deno v2.0.0 or later installed to run this repo.

Start a dev server:

```sh
$ deno task dev
```

Optional device identity input:

```sh
$ lsblk -f -o NAME,FSTYPE,LABEL,UUID,PARTLABEL,PARTUUID,PATH,MOUNTPOINTS
$ find /dev/disk -type l -printf '%p -> %l\n'
```

## Deploy

Build production assets:

```sh
$ deno task build
```
