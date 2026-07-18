import { PageComponent } from '@emkodev/emroute';

class ThrowsNoScopedBoundaryPage extends PageComponent {
  override readonly name = 'throws-no-scoped-boundary';

  override async getData(): Promise<null> {
    throw new Error('deliberate Error, no scoped boundary in this directory');
  }

  override renderMarkdown() {
    return 'unreachable';
  }
}

export default new ThrowsNoScopedBoundaryPage();
