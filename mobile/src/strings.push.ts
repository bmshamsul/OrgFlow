/** Strings of push notifications (DR-07). Merged into strings.ts; a key must not repeat across the
 * dictionaries (manageUnits.test.ts checks). */
export const pushEn = {
  pushSection: "Notifications on this phone",
  pushSwitch: "Push notifications",
  pushSwitchHelp: "Get a message on this phone when something needs you. It never shows details.",
  pushNotSetUp: "Push notifications are not set up on this server's app build.",
  pushOffForOrganization: "Push notifications are switched off for this organization.",
  pushBlocked:
    "Notifications are blocked for OrgFlow in the phone's settings. Allow them there to turn this on.",
  pushFailed: "Push notifications could not be turned on. Try again later.",
  pushAskTitle: "Get notified on this phone?",
  pushAskBody:
    "OrgFlow can send a message to this phone when an approval, a request or a reminder needs you. The message only says there is something new; the details stay in the app. You can change this in Me.",
  pushAskAllow: "Allow",
  pushPreview: "What a push message shows",
  pushPreviewMinimal: "Only that something is new (recommended)",
  pushPreviewTitle: "The notification title",
  pushPreviewHelp:
    "Message text can appear on a locked phone screen. The title can name a person or a request.",
} as const;
