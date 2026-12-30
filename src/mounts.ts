export interface Mount {
  point: string;
  type: string;
  options: string;
}

export function parseMounts(procMounts: string): Mount[] {
  const unescape = (s: string) => s.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
  return procMounts
    .split('\n')
    .map((line) => line.split(' '))
    .filter((fields) => fields.length >= 4)
    .map((fields) => ({ point: unescape(fields[1]), type: fields[2], options: unescape(fields[3]) }));
}

/** Whether the path lives on a Windows drive shared into WSL, where Linux gets no change events. */
export function isWindowsDrive(path: string, mounts: Mount[]): boolean {
  let best: Mount | undefined;
  for (const mount of mounts) {
    const prefix = mount.point.endsWith('/') ? mount.point : `${mount.point}/`;
    // Later entries shadow earlier ones mounted at the same point.
    if ((path === mount.point || path.startsWith(prefix)) && (!best || mount.point.length >= best.point.length)) {
      best = mount;
    }
  }
  if (!best) {
    return false;
  }
  return (
    best.type === 'drvfs' ||
    (best.type === '9p' && best.options.includes('aname=drvfs')) ||
    (best.type === 'virtiofs' && best.point.startsWith('/mnt/'))
  );
}
