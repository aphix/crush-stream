import { codesOf } from "./resident-spine.ts";

/** First names at home in every family of the city. */
const ANY_WOMAN = ["Chloe", "Dana", "Emma", "Grace", "June", "Maya", "Naomi", "Olivia", "Zoe"] as const;
const ANY_MAN = ["Ben", "Daniel", "Eli", "Gabriel", "Leo", "Marcus", "Sam", "Theo", "Zane"] as const;

/** `families`' part of the city: `ofCity`; `tones` and `hairs`: the first and last step usual in it on the scales of skin (0 fair to 15 dark) and natural hair (0 black to 13 platinum). */
type Background = {
  readonly about: string;
  readonly ofCity: number;
  readonly tones: readonly [number, number];
  readonly hairs: readonly [number, number];
  readonly women: readonly string[];
  readonly men: readonly string[];
  readonly families: readonly string[];
};

/** Where a person's family comes from: which names are likely, and how fair or dark they and their hair may be. Nothing else in the city reads it. */
const BACKGROUNDS = {
  africanAmerican: {
    about: "African American",
    ofCity: 0.36,
    tones: [6, 15],
    hairs: [0, 5],
    women: [...ANY_WOMAN, "Aaliyah", "Amara", "Angela", "Bianca", "Carmen", "Danielle", "Deja", "Imani", "Jada", "Jasmine", "Keisha", "Michelle", "Nia", "Sade", "Simone", "Tamika", "Tasha"],
    men: [...ANY_MAN, "Andre", "Anthony", "Darius", "Isaiah", "Jamal", "James", "Kareem", "Malik", "Omar", "Raymond", "Reggie", "Terrell", "Tyrone", "Vince", "Xavier"],
    families: ["Baker", "Banks", "Bell", "Brooks", "Coleman", "Edwards", "Foster", "Gibson", "Grant", "Hayes", "Jackson", "Jenkins", "Lee", "Mack", "Martin", "Mitchell", "Owens", "Price", "Robinson", "Smith", "Walker", "Washington", "Young"],
  },
  westAfrican: {
    about: "West African",
    ofCity: 0.06,
    tones: [12, 15],
    hairs: [0, 2],
    women: [...ANY_WOMAN, "Abena", "Adaeze", "Amara", "Esther", "Fatou", "Ngozi", "Nia", "Sade", "Zainab"],
    men: [...ANY_MAN, "Chidi", "Emeka", "Isaiah", "James", "Kofi", "Kwame", "Mohamed", "Ousmane", "Tunde"],
    families: ["Adeyemi", "Boateng", "Cole", "Diallo", "Ibrahim", "Mensah", "Okafor", "Okoye", "Traore"],
  },
  latino: {
    about: "Latino",
    ofCity: 0.18,
    tones: [2, 10],
    hairs: [0, 8],
    women: [...ANY_WOMAN, "Alma", "Ana", "Angela", "Bianca", "Camila", "Carmen", "Elena", "Gabriela", "Ines", "Isabel", "Jasmine", "Lucia", "Rosa", "Sofia", "Valentina"],
    men: [...ANY_MAN, "Anthony", "Carlos", "Diego", "Felix", "Hector", "Javier", "Luis", "Mateo", "Miguel", "Nico", "Omar", "Pedro", "Rafael", "Santiago", "Tomas", "Xavier"],
    families: ["Alvarez", "Castillo", "Cruz", "Diaz", "Flores", "Garcia", "Gonzalez", "Herrera", "Lopez", "Martin", "Mendez", "Morales", "Ortiz", "Perez", "Ramos", "Reyes", "Rivera", "Santos", "Silva", "Torres", "Vargas"],
  },
  eastAsian: {
    about: "East and Southeast Asian",
    ofCity: 0.08,
    tones: [0, 4],
    hairs: [0, 3],
    women: [...ANY_WOMAN, "Angela", "Hana", "Ling", "Linh", "Mei", "Michelle", "Mina", "Yuna"],
    men: [...ANY_MAN, "Andrew", "Hao", "Jin", "Kenji", "Kevin", "Minh", "Wei"],
    families: ["Chen", "Kim", "Lee", "Lin", "Nguyen", "Park", "Reyes", "Santos", "Tanaka", "Tran", "Wang", "Wong", "Young", "Zhang"],
  },
  southAsian: {
    about: "South Asian",
    ofCity: 0.06,
    tones: [4, 12],
    hairs: [0, 3],
    women: [...ANY_WOMAN, "Anika", "Asha", "Divya", "Farah", "Leela", "Meera", "Nadia", "Priya", "Sana"],
    men: [...ANY_MAN, "Arjun", "Dev", "Imran", "Kevin", "Nikhil", "Omar", "Ravi", "Rohan", "Sanjay", "Vikram"],
    families: ["Ahmed", "Das", "Gupta", "Khan", "Patel", "Rahman", "Reddy", "Shah", "Sharma", "Singh"],
  },
  european: {
    about: "European",
    ofCity: 0.2,
    tones: [0, 4],
    hairs: [0, 13],
    women: [...ANY_WOMAN, "Angela", "Anna", "Claire", "Danielle", "Elena", "Hannah", "Julia", "Kate", "Lena", "Megan", "Michelle", "Molly", "Nadia", "Sofia", "Theresa"],
    men: [...ANY_MAN, "Adam", "Andrew", "Anthony", "Felix", "James", "Kevin", "Luca", "Michael", "Nico", "Patrick", "Paul", "Raymond", "Sean", "Stefan", "Tomas", "Vince"],
    families: ["Baker", "Bell", "Dupont", "Edwards", "Foster", "Grant", "Hughes", "Kelly", "Kowalski", "Martin", "Mitchell", "Murphy", "Novak", "Price", "Romano", "Russo", "Schmidt", "Smith", "Sullivan", "Walker", "Young"],
  },
  middleEastern: {
    about: "Middle Eastern",
    ofCity: 0.06,
    tones: [1, 7],
    hairs: [0, 7],
    women: [...ANY_WOMAN, "Amira", "Farah", "Hana", "Leila", "Maryam", "Nadia", "Rania", "Samira", "Yara", "Zainab"],
    men: [...ANY_MAN, "Adam", "Hassan", "Kareem", "Malik", "Mohamed", "Omar", "Rami", "Sami", "Tariq", "Yusuf", "Ziad"],
    families: ["Ahmed", "Aziz", "Haddad", "Hassan", "Ibrahim", "Khan", "Khoury", "Mansour", "Nasser", "Rahman", "Shah"],
  },
} as const satisfies Readonly<Record<string, Background>>;

export const BACKGROUND = codesOf(BACKGROUNDS);
export const BACKGROUND_ROWS: readonly Background[] = Object.values(BACKGROUNDS);

const everyName = (listOf: (row: Background) => readonly string[]): readonly string[] => [...new Set(BACKGROUND_ROWS.flatMap(listOf))].sort();

/** The city's names, each once: a row's name fields are indices into these. */
export const FEMALE_NAMES = everyName((row) => row.women);
export const MALE_NAMES = everyName((row) => row.men);
export const FAMILY_NAMES = everyName((row) => row.families);
