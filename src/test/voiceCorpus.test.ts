/**
 * How shopkeepers actually say khata lines, and what each one means.
 * Every line must come out right: name, amount and direction
 * (credit = the shop gave, payment = the shop got).
 */
import { describe, expect, it } from "vitest";
import { matchNames, parseVoice, pickBest, splitVoice, wordsToNumber } from "@/lib/voice/parse";

const CORPUS: [string, string, number, "credit" | "payment" | null, string?][] = [
  // Roman Urdu, shop gave
  ["Ali ko 500 udhar", "ali", 500, "credit"],
  ["ali ko 500 rupay diye", "ali", 500, "credit"],
  ["aslam ko dhai hazar diye", "aslam", 2500, "credit"],
  ["Aslam 1.5 lakh ka maal le gaya", "aslam", 150000, "credit"],
  ["Bilal ne 300 ka saman liya", "bilal", 300, "credit"],
  ["Ali ko 500 ka cheeni udhar", "ali", 500, "credit", "cheeni"],
  ["Ali Khan ne 1200 dene hain", "ali khan", 1200, "credit"],
  ["Shahid bhai 700 udhar likh do", "shahid bhai", 700, "credit"],
  ["Rashid ko 250 wapas kiye", "rashid", 250, "credit"],
  ["Nasir 450 ka doodh le gaya", "nasir", 450, "credit", "doodh"],
  ["Imran ki taraf 900 baqi", "imran", 900, "credit"],
  ["Zubair ko paune do sau diye", "zubair", 175, "credit"],
  ["Kashif ko sawa sau ka udhar", "kashif", 125, "credit"],
  ["Tariq ko 2 hazar 500 diye", "tariq", 2500, "credit"],
  ["Farhan ko 5k udhar", "farhan", 5000, "credit"],
  ["Usman ko 1,250 diye", "usman", 1250, "credit"],
  ["Waseem ne 500 udhar liye", "waseem", 500, "credit"],
  ["Ahmed 800 udhar", "ahmed", 800, "credit"],
  // Roman Urdu, shop got
  ["Ali ne 500 jama karaye", "ali", 500, "payment"],
  ["Ali ne 500 diye", "ali", 500, "payment"],
  ["Rehman Sahab se 2000 mile", "rehman sahab", 2000, "payment"],
  ["Bilal se saadhe teen hazar mile", "bilal", 3500, "payment"],
  ["Hamid 1000 de gaya", "hamid", 1000, "payment"],
  ["Kamran ne udhar wapas kar diya 600", "kamran", 600, "payment"],
  ["Sajid se 1500 wasool kiye", "sajid", 1500, "payment"],
  ["Naveed ne 300 ada kiye", "naveed", 300, "payment"],
  ["Junaid se 400 liye", "junaid", 400, "payment"],
  ["Faisal ke 2000 aaye", "faisal", 2000, "payment"],
  ["Adeel ne pachas rupay jama karwaye", "adeel", 50, "payment"],
  ["Akram ne dedh hazar wapis kiye", "akram", 1500, "payment"],
  ["Yasir ne ek hazar paanch sau jama kiye", "yasir", 1500, "payment"],
  ["Qasim ne do lakh pachas hazar diye", "qasim", 250000, "payment"],
  // Urdu script
  ["علی کو 500 ادھار", "علی", 500, "credit"],
  ["علی کو پانچ سو روپے ادھار دیے", "علی", 500, "credit"],
  ["علی نے ۱۲۰۰ روپے جمع کرائے", "علی", 1200, "payment"],
  ["بلال سے ڈھائی ہزار ملے", "بلال", 2500, "payment"],
  ["اسلم کو ڈیڑھ ہزار کا سامان دیا", "اسلم", 1500, "credit"],
  ["حامد نے بارہ سو روپے دیے", "حامد", 1200, "payment"],
  ["عمران کے 700 باقی ہیں", "عمران", 700, "credit"],
  ["ثاقب ساڑھے چار سو کی چینی لے گیا", "ثاقب", 450, "credit", "چینی"],
  ["زاہد نے 3000 واپس کیے", "زاہد", 3000, "payment"],
  ["ناصر سے پانچ ہزار وصول", "ناصر", 5000, "payment"],
  ["شاہد بھائی کو 900 ادھار دیے", "شاہد بھائی", 900, "credit"],
  ["محمد اسلم نے دو لاکھ ادا کیے", "محمد اسلم", 200000, "payment"],
  ["اکرم کو سوا ہزار ادھار", "اکرم", 1250, "credit"],
  // English
  ["Bilal paid 1,200", "bilal", 1200, "payment"],
  ["received 500 from Ali", "ali", 500, "payment"],
  ["gave 300 to Hamid", "hamid", 300, "credit"],
  ["Ali took 450 on credit", "ali", 450, "credit"],
  ["Aslam owes 2000", "aslam", 2000, "credit"],
  ["Imran gave 750", "imran", 750, "payment"],
  ["Muhammad Aslam 300 udhar", "muhammad aslam", 300, "credit"],
  ["Rs. 500 udhar Ali", "ali", 500, "credit"],
  ["Ali 500/- jama", "ali", 500, "payment"],
  // Held-out lines (written after the rules, then fixed where they failed)
  ["Shoaib ki 1200 ki payment aayi", "shoaib", 1200, "payment"],
  ["Paid 500 to Sohail", "sohail", 500, "credit"],
  ["Saleem ko teen sau pachas udhar diye", "saleem", 350, "credit"],
  ["Kashif 600 ka ghee udhar le gaya", "kashif", 600, "credit", "ghee"],
  ["Danish ko 50 wapis diye", "danish", 50, "credit"],
  ["عامر نے پچیس سو روپے بھیجے", "عامر", 2500, "payment"],
  ["طاہر کو تین ہزار دو سو ادھار", "طاہر", 3200, "credit"],
  ["سلیم سے دو ہزار لیے", "سلیم", 2000, "payment"],
  ["Got 700 from Kamran", "kamran", 700, "payment"],
  ["Ali 500", "ali", 500, null],
];

describe("voice corpus", () => {
  it.each(CORPUS)("%s", (text, name, amount, kind, note) => {
    const r = parseVoice(text);
    expect({ name: r.name, amount: r.amount, kind: r.kind }).toEqual({ name, amount, kind });
    if (note) expect(r.note).toBe(note);
  });
});

describe("voice: more numbers", () => {
  it.each([
    [["saadhe", "teen", "hazar"], 3500],
    [["ساڑھے", "چار", "سو"], 450],
    [["pachees", "sau"], 2500],
    [["pachis", "sau"], 2500],
    [["1.5", "lakh"], 150000],
    [["5", "k"], 5000],
    [["chhappan"], 56],
    [["ninyanve"], 99],
    [["پانسو"], 500],
    [["two", "hundred", "thousand"], 200000],
  ])("%j → %d", (w, n) => expect(wordsToNumber(w)).toBe(n));
  it("'500 do' is 500 and a verb, not 502", () => expect(parseVoice("Ali ko 500 do").amount).toBe(500));
  it("'chay' (tea) is not an amount next to a real one", () => expect(parseVoice("Ali ko chay ka 50 udhar").amount).toBe(50));
});

describe("voice: several entries in one go", () => {
  it("splits two complete entries", () => {
    expect(splitVoice("Ali ko 500 udhar aur Bilal ne 200 jama karaye")).toEqual(["Ali ko 500 udhar", "Bilal ne 200 jama karaye"]);
    expect(splitVoice("علی کو 500 ادھار اور بلال سے 300 ملے")).toEqual(["علی کو 500 ادھار", "بلال سے 300 ملے"]);
  });
  it("keeps a name with 'and' whole", () => {
    expect(splitVoice("Ali and Sons 500 udhar")).toEqual(["Ali and Sons 500 udhar"]);
    expect(splitVoice("Ali ko 500 aur 200 udhar")).toHaveLength(1);
  });
});

describe("voice: choosing among the recogniser's guesses", () => {
  const people = [{ name: "Bilal" }, { name: "Aslam" }, { name: "Ali Khan" }];
  it("prefers the guess with a known customer and an amount", () => {
    const r = pickBest([{ text: "bill ko 500 udhar" }, { text: "Bilal ko 500 udhar" }, { text: "Bilal ko" }], people);
    expect(r.text).toBe("Bilal ko 500 udhar");
  });
  it("keeps the first guess when the others make less sense", () => {
    expect(pickBest([{ text: "Aslam ne 300 diye" }, { text: "aslam nay teen so" }], people).index).toBe(0);
  });
  it("matching keeps the right person on top", () => {
    const list = [{ name: "Ali Khan" }, { name: "Aleem" }, { name: "Ali Raza" }, { name: "محمد اسلم" }, { name: "Waseem Bhai" }];
    expect(matchNames("علی خان", list)[0].person.name).toBe("Ali Khan");
    expect(matchNames("mohd aslam", list)[0].person.name).toBe("محمد اسلم");
    expect(matchNames("وسیم", list)[0].person.name).toBe("Waseem Bhai");
    expect(matchNames("Ali Raza", list)[0].person.name).toBe("Ali Raza");
  });
});
