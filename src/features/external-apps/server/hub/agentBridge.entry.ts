import { runBridge } from '../../../../../scripts/godseye-mcp';

/** The program another AI app starts to use God's Eye (agentLinks.ts). Built into one file, so it needs no other part of
 * this app. It holds no right of its own: every call goes to the open app with that AI app's key. */
void runBridge();
