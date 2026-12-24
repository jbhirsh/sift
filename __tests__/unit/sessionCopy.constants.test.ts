// sessionCopy's fixed strings, from a copy of the module loaded inside the
// test: constants are built when the module loads, so a test that imports it
// at the top of the file never runs while Stryker's mutant of a constant is
// active (the mutant is "static"), and the copy would go untested.

import type * as SessionCopy from '../../src/utils/sessionCopy';

function loadCopy(): typeof SessionCopy {
  let copy: typeof SessionCopy | undefined;
  jest.isolateModules(() => {
    copy = require('../../src/utils/sessionCopy') as typeof SessionCopy;
  });
  if (!copy) throw new Error('sessionCopy did not load');
  return copy;
}

test('the fixed copy, word for word', () => {
  const copy = loadCopy();
  const removed = copy.APPLE_REMOVED_PLAYLIST;
  expect(copy.ACCESS_REQUIRED).toBe('Music library access is required to use Sift.');
  expect(copy.SWIPE_HINT).toBe('Swipe right to keep, left to remove.');
  expect(copy.FIRST_REMOVE_NOTE).toBe(
    `Removed songs stay where they are for now. They're collected in "${removed}" so you can delete them from your library in Music.`,
  );
  expect(copy.FINISH_IN_MUSIC_TITLE).toBe('Finish in Music');
  expect(copy.FINISH_IN_MUSIC_STEPS).toStrictEqual([
    `1. Open the "${removed}" playlist.`,
    '2. Delete its songs from your library:',
  ]);
  expect(copy.FINISH_IN_MUSIC_WAYS).toStrictEqual([
    'On a Mac, select them all, then choose Delete from Library.',
    'On iPhone, press and hold each song, then choose Delete from Library.',
  ]);
  expect(copy.FINISH_IN_MUSIC_NOTE).toBe(
    'Deleting from your library can also take them out of your playlists. That happens when Add & Delete Playlist Songs is on (in Settings, under Music). ' +
      'A song that isn’t in your library has to be removed from its playlist instead.',
  );
  expect(copy.OPEN_MUSIC_TITLE).toBe('Open Music');
  expect(copy.OPEN_MUSIC_FAILED).toStrictEqual({
    title: 'Couldn’t open Music',
    message: 'Open the Music app yourself to finish.',
  });
  expect(copy.SHARE_LIST_TITLE).toBe('Share List');
  expect(copy.SAVE_KEPT_TITLE).toBe('Save kept songs as a playlist');
});
