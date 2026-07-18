import { PageComponent } from '@emkodev/emroute';

/**
 * Flat leaf at /collision-static. Shares a RouteNode with the collision-static/
 * directory below — see collision-static/index.error.ts.
 */
class CollisionStaticLeafPage extends PageComponent {
  override readonly name = 'collision-static-leaf';

  override async getData({ context }: this['DataArgs']): Promise<null> {
    // Only throw for the exact /collision-static match, not when this node
    // is being rendered as a layout ancestor for /collision-static/nested.
    if (context.isLeaf) {
      throw new Error('thrown from the FLAT leaf /collision-static, not from anything nested');
    }
    return null;
  }

  override renderMarkdown() {
    return '```router-slot\n```';
  }

  override renderHTML({ context }: this['RenderArgs']) {
    if (!context.isLeaf) return '<router-slot></router-slot>';
    return 'unreachable';
  }
}

export default new CollisionStaticLeafPage();
