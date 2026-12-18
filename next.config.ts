import type { NextConfig } from 'next';

// The MP4 demuxer and the AAC extension must share the same EncodedPacket class.
// Turbopack can instantiate the modular entry twice across async chunks.
const config: NextConfig = {
  turbopack: {
    resolveAlias: { mediabunny: './node_modules/mediabunny/dist/bundles/mediabunny.mjs' },
  },
};

export default config;
