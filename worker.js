const CALENDAR =
  "https://showmytrades.com/api/public/calendar/v1";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("News Trading Bot is running.");
    }

    if (url.pathname === "/telegram" && request.method === "POST") {
      const update = await request.json();
      ctx.waitUntil(handleTelegram(update, env));
      return new Response("OK");
    }

    return new Response("Not found", { status: 404 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendUpcomingNewsAlerts(env));
  }
};

async function handleTelegram(update, env) {
  const msg = update.message;
  if (!msg?.chat?.id || !msg.text) return;

  const chatId = msg.chat.id;
  const text = msg.text.trim();
  const lower = text.toLowerCase();

  try {
    let events;

    if (
      lower === "/start" ||
      lower === "/help"
    ) {
      await sendTelegram(
        chatId,
        `📰 NEWS TRADING BOT

Ask me:

• News for the week
• Major news today
• News tomorrow
• What's the next major news?
• USD news this week
• What news affects EURUSD this week?`,
        env
      );
      return;
    }

    let days = 7;

    if (lower.includes("today")) {
      days = 1;
    } else if (lower.includes("tomorrow")) {
      days = 2;
    }

    const currency = getCurrencyFilter(text);

    events = await getNews(
      days,
      currency
    );

    const now = Date.now();

    if (
      lower.includes("next") ||
      lower.includes("coming")
    ) {
      events = events
        .filter(e => e.ts * 1000 >= now)
        .sort((a, b) => a.ts - b.ts)
        .slice(0, 5);
    }

    if (lower.includes("today")) {
      const today = new Intl.DateTimeFormat(
        "en-CA",
        { timeZone: "Africa/Accra" }
      ).format(new Date());

      events = events.filter(e =>
        e.time.startsWith(today)
      );
    }

    if (lower.includes("tomorrow")) {
      const tomorrow = new Intl.DateTimeFormat(
        "en-CA",
        { timeZone: "Africa/Accra" }
      ).format(
        new Date(Date.now() + 86400000)
      );

      events = events.filter(e =>
        e.time.startsWith(tomorrow)
      );
    }

    const title =
      lower.includes("week")
        ? "📰 MAJOR NEWS — THIS WEEK"
        : lower.includes("tomorrow")
        ? "📰 MAJOR NEWS — TOMORROW"
        : lower.includes("today")
        ? "📰 MAJOR NEWS — TODAY"
        : "📰 NEXT MAJOR NEWS";

    await sendTelegram(
      chatId,
      formatNews(events, title),
      env
    );

  } catch (error) {
    await sendTelegram(
      chatId,
      `❌ News error: ${error.message}`,
      env
    );
  }
}

async function getNews(days, currency) {
  const url = new URL(CALENDAR);

  url.searchParams.set("days", days);
  url.searchParams.set("impact", "high");

  if (currency) {
    url.searchParams.set(
      "currency",
      currency
    );
  }

  const response = await fetch(
    url.toString()
  );

  if (!response.ok) {
    throw new Error(
      `Calendar API ${response.status}`
    );
  }

  const data = await response.json();

  return data.events || [];
}

function getCurrencyFilter(text) {
  const currencies = [
    "USD",
    "EUR",
    "GBP",
    "JPY",
    "AUD",
    "NZD",
    "CAD",
    "CHF",
    "CNY"
  ];

  const upper = text.toUpperCase();

  const pair = upper.match(
    /\b([A-Z]{3})\s*\/?\s*([A-Z]{3})\b/
  );

  if (pair) {
    const found = pair
      .slice(1, 3)
      .filter(c =>
        currencies.includes(c)
      );

    if (found.length) {
      return [...new Set(found)].join(",");
    }
  }

  const found = currencies.filter(c =>
    new RegExp(`\\b${c}\\b`).test(upper)
  );

  return [...new Set(found)].join(",");
}

function formatNews(events, title) {
  if (!events.length) {
    return `${title}\n\nNo high-impact news found.`;
  }

  events.sort(
    (a, b) => a.ts - b.ts
  );

  let output = `${title}\n\n`;

  for (const e of events) {
    const time =
      new Intl.DateTimeFormat(
        "en-GB",
        {
          timeZone: "Africa/Accra",
          weekday: "short",
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false
        }
      ).format(new Date(e.time));

    output +=
      `🔴 ${e.currency} — ${e.title}\n` +
      `⏰ ${time} Ghana time\n`;

    if (e.forecast) {
      output +=
        `📊 Forecast: ${e.forecast}\n`;
    }

    if (e.previous) {
      output +=
        `📉 Previous: ${e.previous}\n`;
    }

    if (e.actual) {
      output +=
        `📈 Actual: ${e.actual}\n`;
    }

    output += "\n";
  }

  return output.trim();
}

async function sendUpcomingNewsAlerts(env) {
  const events = await getNews(7, "");

  const now = Date.now();

  for (const e of events) {
    const eventTime = e.ts * 1000;
    const minutesUntil = (eventTime - now) / 60000;

    // Alert once during the 30-minute window.
    if (minutesUntil > 25 && minutesUntil <= 30) {
      const cacheKey = new Request(
        `https://news-alert-cache.local/${e.ts}-${e.currency}-${encodeURIComponent(e.title)}`
      );

      const cached = await caches.default.match(cacheKey);

      if (cached) continue;

      const time = new Intl.DateTimeFormat(
        "en-GB",
        {
          timeZone: "Africa/Accra",
          weekday: "short",
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false
        }
      ).format(new Date(e.time));

      const message =
        `🚨 NEWS ALERT — 30 MINUTES\\n\\n` +
        `🔴 ${e.currency} — ${e.title}\\n` +
        `⏰ ${time} Ghana time\\n`;

      const details = [];

      if (e.forecast) details.push(`📊 Forecast: ${e.forecast}`);
      if (e.previous) details.push(`📉 Previous: ${e.previous}`);

      const finalMessage =
        message +
        (details.length ? details.join("\\n") + "\\n" : "") +
        `\\n🔥 HIGH IMPACT`;

      // Replace this with the Telegram chat ID automatically
      // from the first chat that has used the bot.
      const chatId = 5753327795;

      if (!chatId) continue;

      await sendTelegram(
        chatId,
        finalMessage,
        env
      );

      await caches.default.put(
        cacheKey,
        new Response("sent"),
        { expirationTtl: 86400 }
      );
    }
  }
}

async function sendTelegram(
  chatId,
  text,
  env
) {
  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
    {
      method: "POST",
      headers: {
        "content-type":
          "application/json"
      },
      body: JSON.stringify({
        chat_id: chatId,
        text
      })
    }
  );

  if (!response.ok) {
    throw new Error(
      `Telegram ${response.status}`
    );
  }
}
// deployment refresh
// alert deployment
