// Worker isolates initialize their own CommonJS resolver. They cannot rely on
// the utility process's Module._initPaths() or Electron's ASAR loader.
if (process.env.GODS_EYE_NODE_MODULES_DIR) {
  process.env.NODE_PATH = process.env.GODS_EYE_NODE_MODULES_DIR;
  require("node:module").Module._initPaths();
}
