// Stand-in for pdf.js and mammoth when the eval imports src/lib/extract.ts in
// Node: they need browser APIs and the eval only uses chunkText.
export const GlobalWorkerOptions = {};
export default {};
