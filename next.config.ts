import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // An address that starts with "service." (service.backroadiron.com) opens on the page for asking a shop for service.
  async redirects() {
    return [{ source: "/", has: [{ type: "host", value: "service\\..+" }], destination: "/service", permanent: false }];
  },
};

export default nextConfig;
