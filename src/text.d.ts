// Bun imports these as strings (import x from "./f.md" with { type: "text" }) and embeds them in compiled binaries.
declare module "*.md" {
  const text: string;
  export default text;
}
declare module "*/Makefile" {
  const text: string;
  export default text;
}
