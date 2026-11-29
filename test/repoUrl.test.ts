import { describe, expect, it } from 'vitest';
import { parseRepoUrl } from '../src/core/repoUrl';

describe('parseRepoUrl', () => {
  const cases: Array<[string, { owner: string; repo: string; branch?: string } | null]> = [
    ['https://github.com/yu2500k/test-vault', { owner: 'yu2500k', repo: 'test-vault' }],
    ['https://github.com/yu2500k/test-vault/', { owner: 'yu2500k', repo: 'test-vault' }],
    ['https://github.com/yu2500k/test-vault.git', { owner: 'yu2500k', repo: 'test-vault' }],
    ['https://www.github.com/yu2500k/test-vault', { owner: 'yu2500k', repo: 'test-vault' }],
    ['github.com/yu2500k/test-vault', { owner: 'yu2500k', repo: 'test-vault' }],
    ['git@github.com:yu2500k/test-vault.git', { owner: 'yu2500k', repo: 'test-vault' }],
    ['ssh://git@github.com/yu2500k/test-vault.git', { owner: 'yu2500k', repo: 'test-vault' }],
    ['yu2500k/test-vault', { owner: 'yu2500k', repo: 'test-vault' }],
    [
      'https://github.com/yu2500k/test-vault/tree/develop',
      { owner: 'yu2500k', repo: 'test-vault', branch: 'develop' },
    ],
    [
      'https://github.com/yu2500k/test-vault/tree/feature/sync',
      { owner: 'yu2500k', repo: 'test-vault', branch: 'feature/sync' },
    ],
    [
      'https://github.com/yu2500k/test-vault/blob/main/notes/a.md',
      { owner: 'yu2500k', repo: 'test-vault', branch: 'main' },
    ],
    [
      'https://github.com/yu2500k/test-vault?tab=readme-ov-file#readme',
      { owner: 'yu2500k', repo: 'test-vault' },
    ],
    ['https://gitlab.com/yu2500k/test-vault', null],
    ['https://github.com/yu2500k', null],
    ['', null],
    ['   ', null],
  ];

  it.each(cases)('%s', (input, expected) => {
    expect(parseRepoUrl(input)).toEqual(expected);
  });
});
