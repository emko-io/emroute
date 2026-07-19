import { PageComponent } from "@emkodev/emroute";

/**
 * Flat leaf at /collision-dynamic/:id. Shares a RouteNode with the
 * collision-dynamic/[id]/ directory below — see collision-dynamic/[id]/index.error.ts.
 */
class CollisionDynamicLeafPage extends PageComponent {
  override readonly name = "collision-dynamic-leaf";

  override async getData({ context }: this["DataArgs"]): Promise<null> {
    // Only throw for the exact /collision-dynamic/:id match, not when this
    // node is being rendered as a layout ancestor for the nested route.
    if (context.isLeaf) {
      throw new Error("thrown from the FLAT leaf /collision-dynamic/:id, not from anything nested");
    }
    return null;
  }

  override renderMarkdown() {
    return "```router-slot\n```";
  }

  override renderHTML({ context }: this["RenderArgs"]) {
    if (!context.isLeaf) return "<router-slot></router-slot>";
    return "unreachable";
  }
}

export default new CollisionDynamicLeafPage();
