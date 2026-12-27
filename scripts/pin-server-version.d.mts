export declare const TAG_PATTERN: RegExp;

export declare function platformAssetsFor(tag: string): string[];

export declare function compareTagsDesc(a: string, b: string): number;

export declare function readUnsupportedVersion(source: string): { major: number; minor: number; patch: number };

export declare function pickPinnableRelease(
    releases: { tag_name?: string; draft?: boolean; prerelease?: boolean; assets?: { name: string }[] }[],
    unsupported: { major: number; minor: number; patch: number }
): string | undefined;

export declare function rewritePin(source: string, tag: string): string;
