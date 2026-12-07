// Per-type panel layouts for blocks whose controls depend on state (design/Capo, DualDetune).
// A view picks which nodes to show, in which sections, under which labels. Generic blocks
// return null and render from the tree as usual.
import type { Node, Tree } from "./model";
import { PITCH, PITCH_V2 } from "./blocks";
import { t } from "./i18n.svelte";

export interface ViewParam { node: Node; label: string }
export interface ViewSection { title: string; params: ViewParam[] }

export function blockView(tree: Tree, path: string): ViewSection[] | null {
  return path === PITCH ? pitchView(tree) : null;
}

function pitchView(tree: Tree): ViewSection[] {
  const pick = (base: string, key: string, label?: string): ViewParam[] => {
    const node = tree.get(`${base}\\${key}`);
    return node ? [{ node, label: label ?? node.desc }] : [];
  };
  const dual = tree.get(`${PITCH_V2}\\on_off`)?.value === "ON";
  if (dual) {
    return [
      { title: t("editor.view.voice1"), params: [...pick(PITCH, "detune"), ...pick(PITCH, "pan"), ...pick(PITCH, "lvl1", t("editor.view.wetMix"))] },
      { title: t("editor.view.voice2"), params: [...pick(PITCH_V2, "detune"), ...pick(PITCH_V2, "pan"), ...pick(PITCH_V2, "lvl", t("editor.view.wetMix"))] },
    ];
  }
  const expression = tree.get(`${PITCH}\\mode`)?.value === "Expression";
  return [
    { title: t("editor.view.pitch"), params: [...pick(PITCH, "pitch", t("editor.view.capo")), ...pick(PITCH, "detune", t("editor.view.fineTune")), ...pick(PITCH, "pan")] },
    {
      title: t("editor.view.mix"),
      params: [
        ...pick(PITCH, "mix", t("editor.view.dryMix")), ...pick(PITCH, "lvl1", t("editor.view.wetMix")), ...pick(PITCH, "hi_cut", t("editor.view.hiCut")), ...pick(PITCH, "mode"),
        // Only meaningful (and visible on the device) in Expression mode.
        ...(expression ? [...pick(PITCH, "min_p"), ...pick(PITCH, "max_p"), ...pick(PITCH, "exc")] : []),
      ],
    },
  ];
}
