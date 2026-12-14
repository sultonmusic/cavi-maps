// A picture for a town's card: photographs from Wikimedia Commons (the ones Wikipedia shows), scaled
// down and served from public/city-photos so the map stays offline. Their licences ask for the author
// and the licence beside the picture. A town with no free photograph there has no entry.
export type CityPhoto = { file: string; author: string; license: string; page: string };

export const CITY_PHOTOS: Record<string, CityPhoto> = {
  "Душанбе": { file: 'dushanbe.jpg', author: "Adam Harangozó", license: "CC BY-SA 4.0", page: "https://commons.wikimedia.org/wiki/File:Panorama_with_buildings,_Dushanbe.jpg" },
  "Вахдат": { file: 'vahdat.jpg', author: "VASHGIRD", license: "CC BY-SA 4.0", page: "https://commons.wikimedia.org/wiki/File:%D0%92%D0%B0%D2%B3%D0%B4%D0%B0%D1%82._%D0%9C%D0%B0%D0%BD%D0%B7%D0%B0%D1%80%D0%B0%D0%B8_%D1%83%D0%BC%D1%83%D0%BC%D0%B8%D0%B8_%D1%88%D0%B0%D2%B3%D1%80.tif" },
  "Гиссар": { file: 'hisor.jpg', author: "Steve Evans", license: "CC BY 2.0", page: "https://commons.wikimedia.org/wiki/File:Hisor-Tajikistan1.jpg" },
  "Гарм": { file: 'gharm.jpg', author: "Friejose", license: "CC BY-SA 3.0", page: "https://commons.wikimedia.org/wiki/File:Garm-stadium.jpg" },
  "Худжанд": { file: 'khujand.jpg', author: "EH", license: "CC BY-SA 4.0", page: "https://commons.wikimedia.org/wiki/File:View_to_Khujand.JPG" },
  "Истаравшан": { file: 'istaravshan.jpg', author: "Bertramz", license: "CC BY-SA 3.0", page: "https://commons.wikimedia.org/wiki/File:Istaravshan,MugTeppe1.jpg" },
  "Канибадам": { file: 'konibodom.jpg', author: "Bertramz", license: "CC BY-SA 3.0", page: "https://commons.wikimedia.org/wiki/File:Konibodom,bazar.jpg" },
  "Исфара": { file: 'isfara.jpg', author: "Ibrahim Rustamov", license: "CC BY-SA 3.0", page: "https://commons.wikimedia.org/wiki/File:Isfara_welcome_cropped.jpg" },
  "Пенджикент": { file: 'panjakent.jpg', author: "Harry Breault", license: "CC BY-SA 4.0", page: "https://commons.wikimedia.org/wiki/File:Panjakent_7-4-19.jpg" },
  "Истиклол": { file: 'istiqlol.jpg', author: "Bertramz", license: "CC BY-SA 3.0", page: "https://commons.wikimedia.org/wiki/File:OldTaboshar1.jpg" },
  "Бохтар": { file: 'bokhtar.jpg', author: "Sjrstudio", license: "CC BY-SA 4.0", page: "https://commons.wikimedia.org/wiki/File:%D0%91%D0%BE%D1%85%D1%82%D0%B0%D1%80_2018.jpg" },
  "Нурек": { file: 'norak.jpg', author: "Bertramz", license: "CC BY-SA 3.0", page: "https://commons.wikimedia.org/wiki/File:Norak,Lenina.jpg" },
  "Шаартуз": { file: 'shahrituz.jpg', author: "Bertramz", license: "CC BY-SA 3.0", page: "https://commons.wikimedia.org/wiki/File:Shahritus,4kmW.jpg" },
  "Хорог": { file: 'khorog.jpg', author: "Troetona", license: "CC BY-SA 4.0", page: "https://commons.wikimedia.org/wiki/File:Khorog_1.jpg" },
  "Мургаб": { file: 'murghob.jpg', author: "Kondephy", license: "CC BY-SA 4.0", page: "https://commons.wikimedia.org/wiki/File:Murghab_east_entry.jpg" },
};
