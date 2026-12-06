const path = require('node:path');
const {getDefaultConfig} = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
const workspace = path.resolve(__dirname, '../..');
config.watchFolders = [...new Set([...(config.watchFolders || []), path.join(workspace, 'packages'), path.join(workspace, 'node_modules')])];
module.exports = config;
