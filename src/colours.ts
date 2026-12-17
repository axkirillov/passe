export const colourNames = [
  "rosewater", "flamingo", "pink", "mauve", "red", "maroon", "peach", "yellow", "green", "teal", "sky", "sapphire", "blue",
  "lavender", "text", "subtext1", "subtext0", "overlay2", "overlay1", "overlay0", "surface2", "surface1", "surface0", "base",
  "mantle", "crust",
] as const;

export type ColourName = (typeof colourNames)[number];
export type Colours = Record<ColourName, string>;

export const macchiato: Colours = {
  rosewater: "#f4dbd6", flamingo: "#f0c6c6", pink: "#f5bde6", mauve: "#c6a0f6", red: "#ed8796", maroon: "#ee99a0",
  peach: "#f5a97f", yellow: "#eed49f", green: "#a6da95", teal: "#8bd5ca", sky: "#91d7e3", sapphire: "#7dc4e4",
  blue: "#8aadf4", lavender: "#b7bdf8", text: "#cad3f5", subtext1: "#b8c0e0", subtext0: "#a5adcb", overlay2: "#939ab7",
  overlay1: "#8087a2", overlay0: "#6e738d", surface2: "#5b6078", surface1: "#494d64", surface0: "#363a4f",
  base: "#24273a", mantle: "#1e2030", crust: "#181926",
};

export function cssOf(colours: Colours): string {
  const dark = brightness(colours.base) < 128;
  const declarations = colourNames.map((name) => `--${name}:${colours[name]}`).join(";");
  return `:root:root{${declarations};color-scheme:${dark ? "dark" : "light"}}`;
}

function brightness(colour: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b;
}
