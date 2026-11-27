// Names a card may not use: real living public figures, and a few real parties and brands. A card invents a stand-in
// (a mayor, a tech billionaire, the Sunrise Party, a coffee chain called Bean There). Each is matched as whole words,
// in any case. Short on purpose: obvious ones only, with no word that has an ordinary meaning too.

export const DENIED_NAMES: readonly string[] = [
  // Politicians and rulers.
  "donald trump", "trump", "melania", "joe biden", "biden", "kamala", "barack obama", "obama", "hillary clinton",
  "bernie sanders", "ocasio-cortez", "desantis", "marjorie taylor greene", "pelosi", "jd vance", "vladimir putin",
  "putin", "xi jinping", "zelensky", "netanyahu", "kim jong un", "erdogan", "modi", "macron", "boris johnson",
  "king charles", "prince harry", "meghan markle",
  // Business people and broadcasters.
  "elon musk", "elon", "jeff bezos", "bezos", "mark zuckerberg", "zuckerberg", "bill gates", "tim cook", "sam altman",
  "joe rogan", "tucker carlson", "andrew tate", "mrbeast", "oprah", "thunberg",
  // Stars.
  "taylor swift", "beyonce", "beyoncé", "kanye", "kim kardashian", "kardashian", "rihanna", "dj khaled", "lebron",
  "messi", "cristiano ronaldo", "travis kelce", "snoop dogg", "jay-z", "bad bunny", "shakira",
  // Parties.
  "republican", "republicans", "democrat", "democrats", "gop", "maga", "tory", "tories",
  // Brands.
  "walmart", "starbucks", "mcdonald's", "mcdonalds", "burger king", "coca-cola", "pepsi", "nike", "adidas", "tesla",
  "uber", "lyft", "disney", "netflix", "tiktok", "instagram", "facebook", "onlyfans", "red bull", "budweiser",
];
