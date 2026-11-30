// A Plans button for the tab bar, drawn like the built-in Files and Changes
// buttons. It opens (or closes) the plans mod's slide-over; cmd-o and the
// palette send it `plans-button.toggle`.
//
// The slide-over is opened here with openOverlay, not `mod.open`: mod.open
// doesn't take mod.json's kind and frame, and a frameless whole-window dialog
// (the plans mod draws its own dim left half and the panel on the right) is
// what the shipped win98 mod uses for its full screens.
import { View, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, shared, setShared, openOverlay, closeOverlay, nextCommand, checking } from "herdr";

export function toggle() {
  const open = shared("plans.overlay");
  if (open) closeOverlay(open);
  else openOverlay({ mod: "plans", kind: "dialog", frame: "none", width: 1, height: 1 });
}

export default class PlansButton extends View {
  init(_props, cx) {
    if (checking()) return;
    // Dialogs don't outlive the app: an id left over from the last run is stale.
    setShared("plans.overlay", null);
    cx.spawn(async () => {
      for (;;) if ((await nextCommand()) === "toggle") toggle();
    });
  }

  render() {
    const t = theme();
    return h_flex().size_full().gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(h_flex().id("open-plans").h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(t.chrome).text_color(t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => toggle())
        .child(svg("mods/plans-button/plans.svg").size(14)).child("Plans"));
  }
}
