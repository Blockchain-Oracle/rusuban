// pdfmake 0.3 ships no types; this declares the few calls the folder export makes.
declare module 'pdfmake' {
  interface FontFiles {
    normal: Buffer | string;
    bold: Buffer | string;
    italics: Buffer | string;
    bolditalics: Buffer | string;
  }
  interface Created {
    getBuffer(): Promise<Buffer>;
  }
  const pdfmake: {
    addFonts(fonts: Record<string, FontFiles>): void;
    setUrlAccessPolicy(allow: (url: string) => boolean): void;
    setLocalAccessPolicy(allow: (path: string) => boolean): void;
    createPdf(doc: unknown): Created;
  };
  export default pdfmake;
}
