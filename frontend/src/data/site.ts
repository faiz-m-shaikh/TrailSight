/** Address of a file published with the site, which may live under a sub-path. */
export const siteUrl = (path: string) => `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/${path}`;

/** Address of data that is renewed several times a day, and may be kept fresh on another host. */
const DATA = process.env.NEXT_PUBLIC_DATA_URL?.replace(/\/$/, "") || siteUrl("data");
export const dataUrl = (path: string) => `${DATA}/${path}`;
