// PostCSS configuration for Tailwind CSS.
// This is the minimal setup: tailwindcss compiles the @tailwind
// directives from globals.css, and autoprefixer normalizes vendor
// prefixes for older browsers.
const config = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};

export default config;
