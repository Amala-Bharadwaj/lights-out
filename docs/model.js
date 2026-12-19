const Model = {
  async load() {
    this.m = await (await fetch("data/model.json")).json();
  },
  raw(x) {
    const { trees, lr, init, features } = this.m;
    const v = features.map(f => x[f]);
    let s = init;
    for (const t of trees) {
      let n = 0;
      while (t.l[n] !== -1) n = v[t.f[n]] <= t.t[n] ? t.l[n] : t.r[n];
      s += lr * t.v[n];
    }
    return s;
  },
  prob(x) {
    return 1 / (1 + Math.exp(-this.raw(x)));
  },
  features(county, day, prev, next) {
    return {
      prcp: day.prcp, tmax: day.tmax, tmin: day.tmin,
      prcp_prev: prev.prcp, tmax_prev: prev.tmax, tmin_prev: prev.tmin,
      prcp_next: next.prcp,
      icy_prcp: day.tmax <= 2 ? day.prcp : 0,
      cold_drop: prev.tmin - day.tmin,
      gust: day.gust, gust_prev: prev.gust,
      lat: county.lat, lon: county.lon, log_customers: county.log_customers, hist_rate: county.hist_rate,
    };
  },
};
