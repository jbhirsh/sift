// The GIF flows CI records on a PR (scripts/changed-flows.ts).
import { changedFlows, main } from '../../scripts/changed-flows';

describe('changedFlows', () => {
  it('names each changed flow once, sorted', () => {
    const files = ['e2e/gifs/undo.yaml', 'e2e/gifs/swipe-and-undo.yaml', 'e2e/gifs/undo.yaml'];
    expect(changedFlows(files)).toEqual(['swipe-and-undo', 'undo']);
  });

  it('takes only a .yaml directly in e2e/gifs, as the GIF tool does', () => {
    const files = [
      'e2e/gifs/keep.yml',
      'e2e/gifs/shared/open.yaml',
      'e2e/screenshots/screens.yaml',
      '.maestro/sift.yaml',
      'e2e/gifs/README.md',
    ];
    expect(changedFlows(files)).toEqual([]);
  });

  it("leaves out a name that can't go on a command line or in a marker", () => {
    const files = ['e2e/gifs/two words.yaml', 'e2e/gifs/$(boom).yaml', 'e2e/gifs/-x.yaml', 'e2e/gifs/a--b.yaml'];
    expect(changedFlows(files)).toEqual([]);
  });
});

describe('main', () => {
  it('prints the names on one line', () => {
    const lines: string[] = [];
    main(
      () => ['e2e/gifs/b.yaml', 'e2e/gifs/a.yaml'],
      (line) => lines.push(line),
    );
    expect(lines).toEqual(['a b']);
  });

  it('prints an empty line when no flow changed', () => {
    const lines: string[] = [];
    main(
      () => [],
      (line) => lines.push(line),
    );
    expect(lines).toEqual(['']);
  });
});
