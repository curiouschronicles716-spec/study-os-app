export interface HscPresetTopic {
  name: string;
  estimatedMinutes?: number;
  difficulty?: 'easy' | 'medium' | 'hard';
  importance?: 'low' | 'medium' | 'high' | 'critical';
}

export interface HscPresetChapter {
  name: string;
  size_level: 'small' | 'medium' | 'large';
  difficulty: 'easy' | 'medium' | 'hard';
  topics: HscPresetTopic[];
}

export interface HscPresetSubject {
  name: string;
  code: string;
  chapters: HscPresetChapter[];
}

const ch = (
  name: string,
  size_level: 'small' | 'medium' | 'large',
  difficulty: 'easy' | 'medium' | 'hard',
  topics: HscPresetTopic[] = []
): HscPresetChapter => ({ name, size_level, difficulty, topics });

const ls = (
  name: string,
  size: 'small' | 'medium' | 'large',
  difficulty: 'easy' | 'medium' | 'hard'
): HscPresetTopic => ({
  name,
  estimatedMinutes: size === 'small' ? 45 : size === 'large' ? 120 : 75,
  difficulty,
  importance: 'high',
});

export const HSC_SYLLABUS_PRESET: HscPresetSubject[] = [
  {
    name: 'বাংলা ১ম পত্র',
    code: 'BAN-1',
    chapters: [
      ch('১. বাঙ্গালার নব্য লেখকদিগের প্রতি নিবেদন', 'medium', 'easy'),
      ch('২. অপরিচিতা', 'medium', 'easy'),
      ch('৩. বিলাসী', 'small', 'easy'),
      ch('৪. গৃহ', 'medium', 'medium'),
      ch('৫. আহ্বান', 'small', 'easy'),
      ch('৬. আমার পথ', 'medium', 'medium'),
      ch('৭. মানব-কল্যাণ', 'small', 'medium'),
      ch('৮. মাসি-পিসি', 'medium', 'easy'),
      ch('৯. বায়ান্নর দিনগুলো', 'large', 'easy'),
      ch('১০. রেইনকোট', 'large', 'medium'),
      ch('১১. মহাজাগতিক কিউরেটর', 'small', 'easy'),
      ch('১২. নেকলেস', 'medium', 'easy'),
      ch('১৩. বিভীষণের প্রতি মেঘনাদ', 'medium', 'hard'),
      ch('১৪. সোনার তরী', 'small', 'hard'),
      ch('১৫. বিদ্রোহী', 'large', 'hard'),
      ch('১৬. প্রতিদান', 'small', 'easy'),
      ch('১৭. সুচেতনা', 'small', 'hard'),
      ch('১৮. তাহারেই পড়ে মনে', 'small', 'medium'),
      ch('১৯. পদ্মা', 'small', 'medium'),
      ch('২০. আঠারো বছর বয়স', 'small', 'easy'),
      ch('২১. ফেব্রুয়ারি ১৯৬৯', 'small', 'medium'),
      ch('২২. আমি কিংবদন্তির কথা বলছি', 'medium', 'medium'),
      ch('২৩. নূরলদীনের কথা মনে পড়ে যায়', 'medium', 'hard'),
      ch('২৪. ছবি', 'small', 'medium'),
      ch('২৫. লালসালু (উপন্যাস)', 'large', 'medium'),
      ch('২৬. সিরাজউদ্দৌলা (নাটক)', 'large', 'medium'),
    ],
  },
  {
    name: 'ইংরেজি ১ম পত্র',
    code: 'ENG-1',
    chapters: [
      ch('Unit 1: People or Institutions Making History', 'medium', 'easy', [
        ls('Lesson 1: The Unforgettable History', 'large', 'medium'),
        ls('Lesson 2: Nelson Mandela, from Apartheid Fighter to President', 'medium', 'easy'),
        ls('Lesson 3: Two Women', 'medium', 'easy'),
      ]),
      ch('Unit 2: Greatest Scientific Achievements', 'medium', 'medium', [
        ls('Lesson 1: Some of the Greatest Scientific Achievements of the Last 50 Years', 'medium', 'medium'),
        ls('Lesson 2: Science and Technology Against an Age-old Disease', 'small', 'easy'),
        ls('Lesson 3: Scientific Breakthroughs We Are Waiting For – I', 'medium', 'medium'),
        ls('Lesson 4: Scientific Breakthroughs We Are Waiting For – II', 'medium', 'medium'),
      ]),
      ch('Unit 3: Dreams', 'small', 'medium', [
        ls('Lesson 1: What is a Dream?', 'medium', 'medium'),
        ls('Lesson 2: Dream Poems', 'small', 'hard'),
        ls('Lesson 3: I Have a Dream', 'large', 'medium'),
      ]),
      ch('Unit 4: Human Relationships', 'small', 'easy', [
        ls('Lesson 1: Etiquette and Manners', 'small', 'easy'),
        ls('Lesson 2: Love and Friendship', 'small', 'medium'),
        ls('Lesson 3: A Mother in Mannville / Photograph', 'medium', 'medium'),
      ]),
      ch('Unit 5: Adolescence', 'large', 'easy', [
        ls('Lesson 1: The Storm and Stress of Adolescence', 'medium', 'medium'),
        ls('Lesson 2: Adolescence and Some (Related) Problems in Bangladesh', 'medium', 'easy'),
        ls('Lesson 3: Why Does a Child Hate School?', 'small', 'easy'),
        ls('Lesson 4: The Story of Shilpi', 'small', 'easy'),
        ls('Lesson 5: Amazing Children and Teens Who Have Changed the World', 'medium', 'easy'),
      ]),
      ch('Unit 6: Youthful Achievers', 'medium', 'easy', [
        ls('Lesson 1: Sheikh Kamal: Life of an Achiever', 'medium', 'easy'),
        ls('Lesson 2: Affectionate, Lively and Always Smiling', 'small', 'easy'),
        ls('Lesson 3: Brojen Das: On Conquering the English Channel', 'medium', 'medium'),
        ls('Lesson 4: Scaling a Mountain Peak or Riding Your Dream?', 'medium', 'easy'),
        ls('Lesson 5: The Unbeaten Girls', 'medium', 'easy'),
      ]),
      ch('Unit 7: Human Rights', 'medium', 'medium', [
        ls('Lesson 1: Are We Aware of These Rights? – I', 'small', 'easy'),
        ls('Lesson 2: Are We Aware of These Rights? – II', 'small', 'easy'),
        ls('Lesson 3: Rights to Health and Education', 'small', 'medium'),
        ls('Lesson 4: Amerigo, a Street Child', 'small', 'easy'),
      ]),
      ch('Unit 8: Peace and Conflict', 'medium', 'medium', [
        ls('Lesson 1: Conflicts: Causes and Types', 'medium', 'medium'),
        ls('Lesson 2: Crucial Events in the History of Peace', 'medium', 'medium'),
        ls('Lesson 3: The Peace Movement', 'medium', 'medium'),
        ls('Lesson 4: The Old Man at the Bridge', 'small', 'medium'),
      ]),
      ch('Unit 9: Tours and Travels', 'medium', 'easy', [
        ls('Lesson 1: Travelling to a Village in Bangladesh', 'small', 'easy'),
        ls('Lesson 2: Arriving in the Orient', 'medium', 'medium'),
        ls('Lesson 3: Imaginary Travel', 'small', 'medium'),
        ls('Lesson 4: The Wonders of Vilayet', 'medium', 'medium'),
      ]),
      ch('Unit 10: Environment and Nature', 'large', 'medium', [
        ls('Lesson 1: Water, Water Everywhere...', 'small', 'easy'),
        ls('Lesson 2: The Hakaluki Haor', 'medium', 'easy'),
        ls('Lesson 3: The Giant Panda', 'medium', 'medium'),
        ls('Lesson 4: Threats to Tigers of Mangrove Forest', 'medium', 'medium'),
        ls('Lesson 5: Kuakata: Daughter of the Sea', 'medium', 'easy'),
      ]),
      ch('Unit 11: Art and Craft', 'small', 'medium', [
        ls('Lesson 1: What is Beauty?', 'medium', 'hard'),
        ls('Lesson 2: Folk Music', 'medium', 'medium'),
        ls('Lesson 3: Craft', 'small', 'easy'),
      ]),
      ch('Unit 12: Myths and Literature', 'medium', 'hard', [
        ls('Lesson 1: Bengal’s Face', 'small', 'hard'),
        ls('Lesson 2: I Died For Beauty', 'small', 'hard'),
        ls('Lesson 3: The Legend of Gazi', 'medium', 'medium'),
        ls('Lesson 4: Hercules', 'small', 'easy'),
      ]),
    ],
  },
  {
    name: 'তথ্য ও যোগাযোগ প্রযুক্তি (ICT)',
    code: 'ICT',
    chapters: [
      ch('১ম অধ্যায়: তথ্য ও যোগাযোগ প্রযুক্তি: বিশ্ব ও বাংলাদেশ প্রেক্ষিত', 'medium', 'easy'),
      ch('২য় অধ্যায়: কমিউনিকেশন সিস্টেমস ও নেটওয়ার্কিং', 'large', 'medium'),
      ch('৩য় অধ্যায়: সংখ্যা পদ্ধতি ও ডিজিটাল ডিভাইস', 'large', 'hard'),
      ch('৪র্থ অধ্যায়: ওয়েব ডিজাইন পরিচিতি এবং HTML', 'medium', 'easy'),
      ch('৫ম অধ্যায়: প্রোগ্রামিং ভাষা', 'large', 'hard'),
      ch('৬ষ্ঠ অধ্যায়: ডেটাবেজ ম্যানেজমেন্ট সিস্টেম', 'medium', 'medium'),
    ],
  },
  {
    name: 'পদার্থবিজ্ঞান ১ম পত্র',
    code: 'PHY-1',
    chapters: [
      ch('১ম অধ্যায়: ভৌত জগৎ ও পরিমাপ', 'small', 'easy'),
      ch('২য় অধ্যায়: ভেক্টর', 'large', 'medium'),
      ch('৩য় অধ্যায়: গতিবিদ্যা', 'medium', 'medium'),
      ch('৪র্থ অধ্যায়: নিউটনিয়ান বলবিদ্যা', 'large', 'hard'),
      ch('৫ম অধ্যায়: কাজ, শক্তি ও ক্ষমতা', 'medium', 'medium'),
      ch('৬ষ্ঠ অধ্যায়: মহাকর্ষ ও অভিকর্ষ', 'medium', 'medium'),
      ch('৭ম অধ্যায়: পদার্থের গাঠনিক ধর্ম', 'large', 'medium'),
      ch('৮ম অধ্যায়: পর্যাবৃত্ত গতি', 'medium', 'hard'),
      ch('৯ম অধ্যায়: তরঙ্গ', 'medium', 'hard'),
      ch('১০ম অধ্যায়: আদর্শ গ্যাস ও গ্যাসের গতিতত্ত্ব', 'medium', 'medium'),
    ],
  },
  {
    name: 'পদার্থবিজ্ঞান ২য় পত্র',
    code: 'PHY-2',
    chapters: [
      ch('১ম অধ্যায়: তাপগতিবিদ্যা', 'large', 'medium'),
      ch('২য় অধ্যায়: স্থির তড়িৎ', 'large', 'hard'),
      ch('৩য় অধ্যায়: চল তড়িৎ', 'large', 'hard'),
      ch('৪র্থ অধ্যায়: তড়িৎ প্রবাহের চৌম্বক ক্রিয়া ও চুম্বকত্ব', 'medium', 'hard'),
      ch('৫ম অধ্যায়: তাড়িতচৌম্বকীয় আবেশ ও পরিবর্তী প্রবাহ', 'medium', 'hard'),
      ch('৬ষ্ঠ অধ্যায়: জ্যামিতিক আলোকবিজ্ঞান', 'large', 'medium'),
      ch('৭ম অধ্যায়: ভৌত আলোকবিজ্ঞান', 'large', 'medium'),
      ch('৮ম অধ্যায়: আধুনিক পদার্থবিজ্ঞানের সূচনা', 'large', 'medium'),
      ch('৯ম অধ্যায়: পরমাণুর মডেল এবং নিউক্লিয়ার পদার্থবিজ্ঞান', 'medium', 'easy'),
      ch('১০ম অধ্যায়: সেমিকন্ডাক্টর ও ইলেকট্রনিক্স', 'medium', 'easy'),
      ch('১১শ অধ্যায়: জ্যোতির্বিজ্ঞান', 'small', 'easy'),
    ],
  },
  {
    name: 'রসায়ন ১ম পত্র',
    code: 'CHE-1',
    chapters: [
      ch('১ম অধ্যায়: ল্যাবরেটরির নিরাপদ ব্যবহার', 'small', 'easy'),
      ch('২য় অধ্যায়: গুণগত রসায়ন', 'large', 'hard'),
      ch('৩য় অধ্যায়: মৌলের পর্যায়বৃত্ত ধর্ম ও রাসায়নিক বন্ধন', 'large', 'medium'),
      ch('৪র্থ অধ্যায়: রাসায়নিক পরিবর্তন', 'large', 'hard'),
      ch('৫ম অধ্যায়: কর্মমুখী রসায়ন', 'medium', 'easy'),
    ],
  },
  {
    name: 'রসায়ন ২য় পত্র',
    code: 'CHE-2',
    chapters: [
      ch('১ম অধ্যায়: পরিবেশ রসায়ন', 'large', 'medium'),
      ch('২য় অধ্যায়: জৈব রসায়ন', 'large', 'hard'),
      ch('৩য় অধ্যায়: পরিমাণগত রসায়ন', 'large', 'medium'),
      ch('৪র্থ অধ্যায়: তড়িৎ রসায়ন', 'medium', 'hard'),
      ch('৫ম অধ্যায়: অর্থনৈতিক রসায়ন', 'small', 'easy'),
    ],
  },
  {
    name: 'জীববিজ্ঞান ১ম পত্র (উদ্ভিদবিজ্ঞান)',
    code: 'BIO-1',
    chapters: [
      ch('১ম অধ্যায়: কোষ ও এর গঠন', 'large', 'hard'),
      ch('২য় অধ্যায়: কোষ বিভাজন', 'medium', 'easy'),
      ch('৩য় অধ্যায়: কোষ রসায়ন', 'large', 'hard'),
      ch('৪র্থ অধ্যায়: অণুজীব', 'large', 'medium'),
      ch('৫ম অধ্যায়: শৈবাল ও ছত্রাক', 'medium', 'easy'),
      ch('৬ষ্ঠ অধ্যায়: ব্রায়োফাইটা ও টেরিডোফাইটা', 'small', 'easy'),
      ch('৭ম অধ্যায়: নগ্নবীজী ও আবৃতবীজী উদ্ভিদ', 'medium', 'medium'),
      ch('৮ম অধ্যায়: টিস্যু ও টিস্যুতন্ত্র', 'medium', 'medium'),
      ch('৯ম অধ্যায়: উদ্ভিদ শারীরতত্ত্ব', 'large', 'hard'),
      ch('১০ম অধ্যায়: উদ্ভিদ প্রজনন', 'medium', 'medium'),
      ch('১১শ অধ্যায়: জীবপ্রযুক্তি', 'medium', 'easy'),
      ch('১২শ অধ্যায়: জীবের পরিবেশ, বিস্তার ও সংরক্ষণ', 'small', 'easy'),
    ],
  },
  {
    name: 'জীববিজ্ঞান ২য় পত্র (প্রাণিবিজ্ঞান)',
    code: 'BIO-2',
    chapters: [
      ch('১ম অধ্যায়: প্রাণির বিভিন্নতা ও শ্রেণিবিন্যাস', 'medium', 'medium'),
      ch('২য় অধ্যায়: প্রাণির পরিচিতি (হাইড্রা, ঘাসফড়িং, রুইমাছ)', 'large', 'medium'),
      ch('৩য় অধ্যায়: মানব শারীরতত্ত্ব: পরিপাক ও শোষণ', 'medium', 'easy'),
      ch('৪র্থ অধ্যায়: মানব শারীরতত্ত্ব: রক্ত ও সংবহন', 'large', 'medium'),
      ch('৫ম অধ্যায়: মানব শারীরতত্ত্ব: শ্বাসক্রিয়া ও শ্বসন', 'small', 'easy'),
      ch('৬ষ্ঠ অধ্যায়: মানব শারীরতত্ত্ব: বর্জ্য ও নিষ্কাশন', 'medium', 'medium'),
      ch('৭ম অধ্যায়: মানব শারীরতত্ত্ব: চলন ও অঙ্গচালনা', 'medium', 'medium'),
      ch('৮ম অধ্যায়: মানব শারীরতত্ত্ব: সমন্বয় ও নিয়ন্ত্রণ', 'large', 'hard'),
      ch('৯ম অধ্যায়: মানব জীবনের ধারাবাহিকতা', 'medium', 'medium'),
      ch('১০ম অধ্যায়: মানবদেহের প্রতিরক্ষা', 'medium', 'medium'),
      ch('১১শ অধ্যায়: জিনতত্ত্ব ও বিবর্তন', 'large', 'hard'),
      ch('১২শ অধ্যায়: প্রাণির আচরণ', 'small', 'easy'),
    ],
  },
  {
    name: 'উচ্চতর গণিত ১ম পত্র',
    code: 'HM-1',
    chapters: [
      ch('১ম অধ্যায়: ম্যাট্রিক্স ও নির্ণায়ক', 'medium', 'easy'),
      ch('২য় অধ্যায়: ভেক্টর', 'small', 'medium'),
      ch('৩য় অধ্যায়: সরলরেখা', 'large', 'medium'),
      ch('৪র্থ অধ্যায়: বৃত্ত', 'medium', 'medium'),
      ch('৫ম অধ্যায়: বিন্যাস ও সমাবেশ', 'medium', 'hard'),
      ch('৬ষ্ঠ অধ্যায়: ত্রিকোণমিতিক অনুপাত', 'medium', 'medium'),
      ch('৭ম অধ্যায়: সংযুক্ত কোণের ত্রিকোণমিতিক অনুপাত', 'large', 'hard'),
      ch('৮ম অধ্যায়: ফাংশন ও ফাংশনের লেখচিত্র', 'small', 'easy'),
      ch('৯ম অধ্যায়: অন্তরীকরণ', 'large', 'hard'),
      ch('১০ম অধ্যায়: যোগজীকরণ', 'large', 'hard'),
    ],
  },
  {
    name: 'উচ্চতর গণিত ২য় পত্র',
    code: 'HM-2',
    chapters: [
      ch('১ম অধ্যায়: বাস্তব সংখ্যা ও অসমতা', 'small', 'easy'),
      ch('২য় অধ্যায়: যোগাশ্রয়ী প্রোগ্রাম', 'small', 'easy'),
      ch('৩য় অধ্যায়: জটিল সংখ্যা', 'medium', 'medium'),
      ch('৪র্থ অধ্যায়: বহুপদী ও বহুপদী সমীকরণ', 'large', 'medium'),
      ch('৫ম অধ্যায়: দ্বিপদী বিস্তৃতি', 'medium', 'easy'),
      ch('৬ষ্ঠ অধ্যায়: কনিক', 'large', 'hard'),
      ch('৭ম অধ্যায়: বিপরীত ত্রিকোণমিতিক ফাংশন ও ত্রিকোণমিতিক সমীকরণ', 'medium', 'hard'),
      ch('৮ম অধ্যায়: স্থিতিবিদ্যা', 'large', 'hard'),
      ch('৯ম অধ্যায়: সমতলে বস্তুকণার গতি', 'large', 'hard'),
      ch('১০ম অধ্যায়: বিস্তার পরিমাপ ও সম্ভাবনা', 'medium', 'easy'),
    ],
  },
];
