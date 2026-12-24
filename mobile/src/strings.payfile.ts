/** Strings of salary payment files (delivery B). Merged into strings.ts; a key must not repeat
 * across the dictionaries (manageUnits.test.ts checks). Keys start with `pf`. */
export const payfileEn = {
  pfMyMethodTitle: "How you are paid",
  pfNoMethod: "No payment method is recorded for you yet.",
  pfMethodBank: "Bank account",
  pfMethodWallet: "Mobile wallet",
  pfMethodCash: "Cash",
  pfMethodCheque: "Cheque",
  pfBranch: "Branch",
  pfAccountName: "Account holder",
  pfAccountNumber: "Account number",
  pfWalletNumber: "Wallet number",
  pfStartsOn: "From {date}",
  pfMaskedNote: "Only the last four characters are shown. HR changes this for you.",
  pfFilesTitle: "Payment files",
  pfFilesEmpty: "No payment file has been made for this run. Make one on the web.",
  pfFileRow: "{count} people · {total}",
  pfFileMeta: "{layout} · {date}",
  pfFileExcluded: "{count} left out",
  pfDownload: "Share file",
  pfFileFailed: "Could not open the file. Try again.",
  pfFileUnavailable: "Sharing is not available on this phone.",
} as const;
