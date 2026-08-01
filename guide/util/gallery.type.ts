export interface GalleryDemo {
  caption: string;
  params: Record<string, string>;
}

export interface GallerySource {
  path: string;
  lang: string;
  code: string;
}

export interface GalleryCompiled {
  filename: string;
  url: string;
  bytes: number;
  code: string;
  imports: string[];
}

export interface GalleryEntry {
  name: string;
  title: string;
}

export interface GalleryWidget extends GalleryEntry {
  tag: string;
  tagline: string;
  tags: string[];
  doc: string;
  demos: GalleryDemo[];
  sources: GallerySource[];
  compiled: GalleryCompiled;
}
