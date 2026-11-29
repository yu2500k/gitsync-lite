import { describe, expect, it } from 'vitest';
import {
  basename,
  buildConflictPath,
  dirname,
  extname,
  isExcluded,
  isHiddenPath,
  normalizePath,
} from '../src/core/path';

describe('normalizePath', () => {
  it('normalizes separators and relative segments', () => {
    expect(normalizePath('\\folder\\note.md')).toBe('folder/note.md');
    expect(normalizePath('./a//b/../c.md')).toBe('a/c.md');
    expect(normalizePath('/a/b/')).toBe('a/b');
  });

  it('extracts parts', () => {
    expect(dirname('a/b/c.md')).toBe('a/b');
    expect(dirname('c.md')).toBe('');
    expect(basename('a/b/c.md')).toBe('c.md');
    expect(extname('a/b/c.md')).toBe('.md');
    expect(extname('README')).toBe('');
  });
});

describe('hidden paths', () => {
  it('treats dot segments as hidden', () => {
    expect(isHiddenPath('.obsidian/app.json')).toBe(true);
    expect(isHiddenPath('notes/.secret/x.md')).toBe(true);
    expect(isHiddenPath('notes/x.md')).toBe(false);
  });
});

describe('isExcluded', () => {
  const cases: Array<[string, string[], boolean]> = [
    ['note.md', ['*.md'], true],
    ['folder/note.md', ['*.md'], true],
    ['note.canvas', ['*.canvas'], true],
    ['folder/note.md', ['private/**'], false],
    ['private/note.md', ['private/**'], true],
    ['private/deep/note.md', ['private/**'], true],
    ['notes/private/note.md', ['private/**'], false],
    ['node_modules/foo.js', ['node_modules'], true],
    ['.trash/x.md', ['.trash/**'], true],
    ['a.md', ['# comment', '*.canvas'], false],
    ['image.png', ['**/*.png'], true],
    ['deep/dir/image.png', ['**/*.png'], true],
    ['image.png', ['/image.png'], true],
    ['sub/image.png', ['/image.png'], false],
  ];

  it.each(cases)('%s with %j -> %s', (path, patterns, expected) => {
    expect(isExcluded(path, patterns)).toBe(expected);
  });
});

describe('buildConflictPath', () => {
  it('inserts a device/timestamp suffix before the extension', () => {
    const timestamp = new Date(2026, 0, 2, 3, 4, 5).getTime();
    expect(buildConflictPath('folder/note.md', 'iPhone 15', timestamp)).toBe(
      'folder/note.conflict-iPhone_15-20260102-030405.md',
    );
    expect(buildConflictPath('README', 'pc', timestamp)).toMatch(
      /^README\.conflict-pc-20260102-030405$/,
    );
  });

  it('adds a counter for repeated attempts', () => {
    const timestamp = new Date(2026, 0, 2, 3, 4, 5).getTime();
    expect(buildConflictPath('note.md', 'pc', timestamp, 2)).toBe(
      'note.conflict-pc-20260102-030405-2.md',
    );
  });
});
