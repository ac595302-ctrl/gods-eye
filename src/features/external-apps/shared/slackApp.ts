/** Slack's own "create an app" page opens with every setting filled in. */
export const SLACK_MANIFEST = {
  display_information: { name: "God's Eye", description: 'Your own inbox and notes' },
  features: { bot_user: { display_name: "God's Eye", always_online: false }, app_home: { messages_tab_enabled: true, messages_tab_read_only_enabled: false } },
  oauth_config: { scopes: { bot: ['app_mentions:read', 'channels:history', 'channels:read', 'chat:write', 'groups:history', 'groups:read', 'im:history', 'im:read', 'im:write', 'users:read'] } },
  settings: { event_subscriptions: { bot_events: ['app_mention', 'message.channels', 'message.groups', 'message.im'] }, socket_mode_enabled: true, org_deploy_enabled: false, token_rotation_enabled: false },
};
export const slackCreateUrl = () => `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(SLACK_MANIFEST))}`;
