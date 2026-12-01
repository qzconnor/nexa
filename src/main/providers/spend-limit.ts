/**
 * An error that says the account may spend no more: the credit of an API key is used up, or a gateway
 * in front of the API (Requesty, OpenRouter, LiteLLM …) stops the key at its budget. The turn stopped at
 * the account's limit then, as at a plan's: another account goes on (main/services/auto-switch.ts).
 *
 * Seen or documented wordings: „API Error: 412 This API key, user or group has reached its monthly spend
 * limit.“ (Requesty), „Your credit balance is too low to access the Anthropic API.“, „Insufficient
 * credits“ (OpenRouter, 402), „Budget has been exceeded!“ (LiteLLM), „You exceeded your current quota“.
 */
const SPEND_LIMIT =
  /spend(?:ing)? limit|credit balance is too low|insufficient[ _](?:credits?|funds|balance|quota)|budget (?:has been )?exceeded|exceeded (?:your|its|the) (?:current |monthly )?(?:quota|budget)|out of credits|payment required/i

export function isSpendLimit(text: string | null | undefined): boolean {
  return !!text && SPEND_LIMIT.test(text)
}
