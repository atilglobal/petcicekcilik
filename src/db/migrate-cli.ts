import { getDb } from "@/db/client";

getDb()
  .then(() => {
    console.log("Migration uygulandı. Katalog boşsa başlangıç verisi yazıldı.");
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
