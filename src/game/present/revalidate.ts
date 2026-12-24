/** For a public file whose name stays when its content changes: the browser asks the server each time whether its copy is still good (an unchanged file costs one 304), so an updated player never keeps the old one. */
export const REVALIDATED: Readonly<RequestInit> = { cache: "no-cache" };
