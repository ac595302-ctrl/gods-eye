import { defineConfig } from '@playwright/test';
import {e2eChromeLaunch} from './e2e/helpers/e2eChrome';
import { fileURLToPath } from 'node:url';
export default defineConfig({ testDir:'./e2e', timeout:30000,workers:1,reporter:'list',use:{baseURL:'http://127.0.0.1:3118',channel:'chrome',launchOptions:e2eChromeLaunch(),trace:'off',video:'off'},webServer:{cwd:fileURLToPath(new URL('../',import.meta.url)),command:'npx vite --host 127.0.0.1 --port 3118 --strictPort',url:'http://127.0.0.1:3118',reuseExistingServer:false} });
