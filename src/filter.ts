import { globToRegExp } from './glob';

/** `git` entries only matter to Source Control, never to the Explorer or editors. */
export type PathClass = 'workspace' | 'git' | 'ignore';

export class PathFilter {
  private readonly matchers: { regexp: RegExp; absolute: boolean }[];

  constructor(private readonly root: string, patterns: string[]) {
    this.matchers = patterns.map((pattern) => ({
      regexp: globToRegExp(pattern.replace(/\/+$/, '')),
      absolute: pattern.startsWith('/'),
    }));
  }

  classify(path: string): PathClass {
    const segments = path.split('/');
    const git = segments.indexOf('.git');
    if (git >= 0) {
      const inside = segments.slice(git + 1).join('/');
      return /^(HEAD|index|MERGE_HEAD|packed-refs|refs\/.*)$/.test(inside) && !inside.endsWith('.lock')
        ? 'git'
        : 'ignore';
    }
    return this.isExcluded(path) ? 'ignore' : 'workspace';
  }

  /**
   * True if the path or one of its parents matches. A pattern ending in `/**`
   * excludes a folder's contents but not the folder itself, so that creating
   * e.g. `node_modules` still shows up in the Explorer.
   */
  isExcluded(path: string): boolean {
    let prefix = '';
    for (const segment of path.split('/')) {
      prefix = prefix ? `${prefix}/${segment}` : segment;
      for (const { regexp, absolute } of this.matchers) {
        const candidate = absolute ? `${this.root}/${prefix}` : prefix;
        // "a/b/**" compiles to "^a/b/.*$", which needs something below a/b.
        if (regexp.test(candidate)) {
          return true;
        }
      }
    }
    return false;
  }

  /** True if nothing inside this folder is of interest, so a scan can skip it. */
  isPruned(folder: string): boolean {
    return this.isExcluded(`${folder}/_`);
  }
}
