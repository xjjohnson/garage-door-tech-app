// Metro config: the spring math lives in ../spring-calc, outside this Expo
// project, so Metro has to be told to watch and bundle that folder too.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const springCalc = path.resolve(__dirname, '../spring-calc');

config.watchFolders = [...(config.watchFolders ?? []), springCalc];
// spring-calc has its own node_modules (Vitest) that the app never needs.
const blockSpringCalcModules = new RegExp(`^${path.join(springCalc, 'node_modules').replace(/[/\\^$.*+?()[\]{}|]/g, '\\$&')}[/\\\\].*`);
config.resolver.blockList = [
  ...(Array.isArray(config.resolver.blockList) ? config.resolver.blockList : config.resolver.blockList ? [config.resolver.blockList] : []),
  blockSpringCalcModules,
];

module.exports = config;

// Web screen review only (app/scripts/web-review): expo-sqlite's web build needs a
// .wasm file that is not shipped, and the app already works without a local database,
// so the review swaps it for an empty stub. Does nothing unless WEB_STUB is set.
if (process.env.WEB_STUB) {
  const original = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, name, platform) =>
    name === 'expo-sqlite'
      ? { type: 'sourceFile', filePath: path.join(__dirname, 'scripts/web-review/sqlite-stub.js') }
      : original
        ? original(context, name, platform)
        : context.resolveRequest(context, name, platform);
}
