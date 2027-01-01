const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const coreRoot = path.resolve(projectRoot, "../packages/core");
const coreSrc = path.join(coreRoot, "src");

const config = getDefaultConfig(projectRoot);

config.watchFolders = [...(config.watchFolders || []), coreRoot];

const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  let target = moduleName;
  if (moduleName === "@duet/core") {
    target = path.join(coreSrc, "index.ts");
  } else if (moduleName.startsWith("@duet/core/")) {
    target = path.join(coreSrc, moduleName.slice("@duet/core/".length));
  }
  return defaultResolveRequest
    ? defaultResolveRequest(context, target, platform)
    : context.resolveRequest(context, target, platform);
};

module.exports = config;
