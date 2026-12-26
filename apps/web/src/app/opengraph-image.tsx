import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "72px",
          background: "#000000",
          color: "#FFFFFF",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ fontSize: 28, color: "#9B9B9B", marginBottom: 16 }}>
          Twiggy Genie
        </div>
        <div style={{ fontSize: 64, fontWeight: 600, lineHeight: 1.1 }}>
          Food that fits your diet, ordered by chat
        </div>
        <div style={{ fontSize: 28, color: "#B5B5B5", marginTop: 24 }}>
          Demo catalogue of 120 restaurants and 3,000 dishes in 6 cities
        </div>
      </div>
    ),
    { ...size },
  );
}
