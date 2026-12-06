// Analytics settings: the one place for the ByteBrew keys (CrazyGames' analytics partner).
// The web SDK is bundled (src/vendor/bytebrew-sdk.cjs) and only starts after the first gameplay frame;
// if it cannot reach ByteBrew (offline, ad blocker), the game never notices.
// Players can switch it off on privacy.html. Local and test pages (localhost, LAN, file:) never send
// unless the address has ?bytebrew=1.
export const BYTEBREW = {
  enabled: true,
  gameId: '8abObPqY8',
  sdkKey: '8g+ozFsPHg0/cj7DTZ5krNbLlDiygQMU6M3/rwe6Ds4BUNf8ZzkpslR0ilpJPPws',
  /** ms after the first gameplay frame before the SDK is even loaded */
  startDelay: 2500,
  /** how long to wait for ByteBrew to answer before events are dropped */
  readyTimeout: 20000,
};
