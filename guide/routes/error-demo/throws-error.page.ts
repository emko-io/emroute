import { PageComponent } from '@emkodev/emroute';

class ThrowsErrorPage extends PageComponent {
  override readonly name = 'throws-error';

  override async getData(): Promise<null> {
    throw new Error('deliberate Error from throws-error.page.ts');
  }

  override renderMarkdown() {
    return 'unreachable';
  }
}

export default new ThrowsErrorPage();
