import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Readline uses _ttyWriteDumb when TERM=dumb and leaves \x7f in the line; these tests expect _deleteLeft.
    env: { TERM: 'xterm' }
  }
});
