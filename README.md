# Bell

Bell settles an order only while the New York cash session is open.

Pools on Base trade Coinbase stock and ETF tokens through the night. The token price at 2am is not the cash print. A maker signs an order and keeps both the tokens and the payment in their own wallet. A taker can fill it only from 9:30 to 16:00 New York time, Monday to Friday, outside the standard full-day holidays. Filling burns 1 BELL from the maker. Cancelling is a nonce bump. Bell never holds the tokens between orders.

A day that closes early is still treated as open until 16:00. That is a limit of the clock, not a hidden session.

BELL pays no yield. It is not a share, not an ETF, and not a claim on either side of an order. The contract is unaudited.

The page offers IVVc, IQQc, SOXXc, and USDC as the two sides. The contract accepts any two different tokens. It does not check that a token is the official Coinbase contract.

On Base, chain id 8453:

- BELL token: `0x47F54DB605801c495e818c2FBEf84eb84362cCcc`
- Bell contract: `0xdaB57ADc6B43276F20726694FF9Cf3A9ac70cC74`
- Token launch: `0x177d70468422dbe44d543908bc1986dc5ced49b2e629609c4ac9305a9a9ab21f`
- Contract deploy: `0x293313a7f8e5757c2997064dac5a131efb1d0082460536188db8b995abd92625`

The token takes a 1% buy fee and a 1% sell fee, paired with ETH.

## Use

`npm test` checks the New York clock, the holidays, a fill, a shut-session revert, and the burn.

`node scripts/dev.js` serves the page at http://127.0.0.1:4175.

Deploy, after BELL exists on Base:

```
BELL_ENV=path/to/agent.env node scripts/deploy.js 0xBELLToken
```

The script refuses any chain other than Base mainnet, chain id 8453.
