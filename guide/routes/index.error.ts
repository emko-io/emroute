import { PageComponent, escapeHtml } from '@emkodev/emroute';

class RootErrorPage extends PageComponent {
  override readonly name = 'root-error';

  override renderMarkdown() {
    return '# Something Went Wrong\n\nAn unexpected error occurred. Please try again, or head back to the [homepage](/).';
  }

  override renderHTML(args: this['RenderArgs']) {
    return `<mark-down>${escapeHtml(this.renderMarkdown(args))}</mark-down>`;
  }
}

export default new RootErrorPage();
