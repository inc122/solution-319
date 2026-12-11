export const round2 = (n: number) =>
    Math.round((n + Number.EPSILON) * 100) / 100;

export const cents = (n: number) => Math.round(n * 100);
