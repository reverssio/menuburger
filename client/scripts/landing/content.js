export const BRAND = {
  name: "MenuBurger",
  uppercase: "MENUBURGER",
  monogram: "MB",
  tagline: "Crafted fresh, every order",
  heroSplit: ["MENU", "BURGER"],
  finaleWord: "MENUBURGER"
};

export const LAYERS = [
  {
    piece: "BunTop",
    label: "Brioche Crown",
    shortName: "Crown",
    loaderName: "The Crown",
    title: "Toasted Crown",
    kcal: 130,
    side: "left",
    chip: "Butter brioche · toasted daily",
    spec: "Ø 112 mm",
    copy: "Soft golden brioche baked fresh each morning and toasted cut-side down on the flat-top for a crisp, buttery seal.",
    color: "#e3a14f",
    particles: 220
  },
  {
    piece: "Tomato",
    label: "Tomatoes",
    shortName: "Tomatoes",
    loaderName: "The Tomato",
    title: "Vine Tomatoes",
    kcal: 16,
    side: "right",
    chip: "Vine-ripened · 8 mm cut",
    spec: "3 × 8 mm",
    copy: "Three thick-cut slices of firm, vine-ripened tomato that add clean acidity and hold their structure through every bite.",
    color: "#ea4a2f",
    particles: 100
  },
  {
    piece: "Cheese",
    label: "Cheddar",
    shortName: "Cheddar",
    loaderName: "The Cheddar",
    title: "Aged Cheddar",
    kcal: 112,
    side: "left",
    chip: "Aged sharp cheddar",
    spec: "1.5 mm",
    copy: "Sharp aged cheddar melted directly on the grill so it drapes smoothly over the seared edges of the patty.",
    color: "#f7c22e",
    particles: 110
  },
  {
    piece: "Patty",
    label: "Beef Patty",
    shortName: "Patty",
    loaderName: "The Patty",
    title: "Seared Patty",
    kcal: 225,
    side: "right",
    chip: "180 g chuck & brisket",
    spec: "Ø 118 mm",
    copy: "Freshly ground chuck and brisket smashed hard on seasoned cast iron for deep caramelized crust and a juicy center.",
    color: "#c0703f",
    particles: 150
  },
  {
    piece: "Lettuce",
    label: "Crisp Lettuce",
    shortName: "Lettuce",
    loaderName: "The Leaf",
    title: "Crisp Leaf",
    kcal: 14,
    side: "left",
    chip: "Chilled whole leaf",
    spec: "1 leaf",
    copy: "Whole green leaf lettuce kept chilled until assembly, adding clean crunch while protecting the bottom bun.",
    color: "#86c64f",
    particles: 110
  },
  {
    piece: "BunBottom",
    label: "Brioche Base",
    shortName: "Base",
    loaderName: "The Base",
    title: "Toasted Base",
    kcal: 120,
    side: "right",
    chip: "Lightly toasted · sturdy cut",
    spec: "Ø 110 mm",
    copy: "Cut slightly slimmer from the same butter brioche dough and griddled golden to support the full stack cleanly.",
    color: "#f2cf96",
    particles: 110
  }
];

export const PIECE_ORDER = ["BunBottom", "Lettuce", "Patty", "Cheese", "Tomato", "BunTop"];

export const TOTAL_CALORIES = LAYERS.reduce((sum, item) => sum + item.kcal, 0);
