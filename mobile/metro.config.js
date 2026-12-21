const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const coreRoot = path.resolve(projectRoot, "../packages/core");
const coreSrc = path.join(coreRoot, "src");

const config = getDefaultConfig(projectRoot);

config.watchFolders = [...(config.watchFolders || []), coreRoot];

const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === "@duet/core") {
    const target = path.join(coreSrc, "index.ts");
    return defaultResolveRequest
      ? defaultResolveRequest(context, target, platform)
      : context.resolveRequest(context, target, platform);
  }
  if (moduleName.startsWith("@duet/core/")) {
    const sub = moduleName.slice("@duet/core/".length);
    const target = path.join(coreSrc, sub);
    return defaultResolveRequest
      ? defaultResolveRequest(context, target, platform)
      : context.resolveRequest(context, target, platform);
  }
  return defaultResolveRequest
    ? defaultResolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
