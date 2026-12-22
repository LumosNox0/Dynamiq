/** Area leaves deliberately carry an editor type so more editors can be added later. */
export type WorkspaceNode = WorkspaceArea | WorkspaceSplit;
export interface WorkspaceArea { kind: "area"; id: string; editor: "fractal"; }
export interface WorkspaceSplit { kind: "split"; id: string; direction: "horizontal" | "vertical"; ratio: number; first: WorkspaceNode; second: WorkspaceNode; }
export function area(id: string): WorkspaceArea { return { kind: "area", id, editor: "fractal" }; }
export function findArea(node: WorkspaceNode, id: string): WorkspaceArea | null {
  if (node.kind === "area") return node.id === id ? node : null;
  return findArea(node.first, id) ?? findArea(node.second, id);
}
export function areas(node: WorkspaceNode): WorkspaceArea[] {
  return node.kind === "area" ? [node] : [...areas(node.first), ...areas(node.second)];
}
export function splitArea(node: WorkspaceNode, id: string, direction: WorkspaceSplit["direction"], newId: string, splitId: string): WorkspaceNode {
  if (node.kind === "area") return node.id === id ? { kind: "split", id: splitId, direction, ratio: 0.5, first: node, second: area(newId) } : node;
  return { ...node, first: splitArea(node.first, id, direction, newId, splitId), second: splitArea(node.second, id, direction, newId, splitId) };
}
/** Find a leaf in the sibling subtree that borders the removed leaf. */
export function neighborAfterClose(node: WorkspaceNode, id: string): string | null {
  if (node.kind === "area") return null;
  const edge = (child: WorkspaceNode, last: boolean): string => {
    while (child.kind === "split") child = last ? child.second : child.first;
    return child.id;
  };
  if (node.first.kind === "area" && node.first.id === id) return edge(node.second, false);
  if (node.second.kind === "area" && node.second.id === id) return edge(node.first, true);
  return neighborAfterClose(node.first, id) ?? neighborAfterClose(node.second, id);
}

/** Remove a leaf and promote the entire sibling subtree; never remove the last area. */
export function closeArea(node: WorkspaceNode, id: string): WorkspaceNode {
  if (node.kind === "area") return node;
  if (node.first.kind === "area" && node.first.id === id) return node.second;
  if (node.second.kind === "area" && node.second.id === id) return node.first;
  return { ...node, first: closeArea(node.first, id), second: closeArea(node.second, id) };
}
export function setSplitRatio(node: WorkspaceNode, id: string, ratio: number): WorkspaceNode {
  if (node.kind === "area") return node;
  return { ...node, ratio: node.id === id && Number.isFinite(ratio) ? Math.max(0.1, Math.min(0.9, ratio)) : node.ratio,
    first: setSplitRatio(node.first, id, ratio), second: setSplitRatio(node.second, id, ratio) };
}

