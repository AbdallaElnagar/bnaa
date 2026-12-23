// Desktop styles are plain CSS. This empty config stops Vite from
// inheriting the web app's PostCSS config in the repo root, which
// requires tailwindcss (not a desktop dependency) and breaks clean
// Windows CI builds.
export default { plugins: {} };
