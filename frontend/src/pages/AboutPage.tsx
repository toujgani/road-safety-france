import { t, tr } from '../i18n';
import { Card } from '../components/UiBlocks';

export function AboutPage() {
  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1>{t('About')} · Road Safety France</h1>
        <p className="text-sm mt-2">
          {tr('Data provenance and methodology', 'Sources et méthode', 'مصادر البيانات والمنهجية')}
        </p>
      </div>
      <Card title={tr('Original data', 'Données d’origine', 'البيانات الأصلية')}>
        <div className="space-y-3 text-sm leading-relaxed">
          <p>
            {tr(
              'ONISR publishes the 2024 BAAC road accident records. Each row represents a road user.',
              'Les données BAAC 2024 de l’ONISR décrivent les accidents corporels de la route. Chaque ligne représente un usager.',
              'تصف بيانات BAAC لعام 2024 المنشورة من ONISR الحوادث المرورية التي أدت إلى إصابات. يمثل كل صف مستخدمًا للطريق.',
            )}
          </p>
          <p>
            <code>base_finale.csv</code> · {tr('Backup', 'Sauvegarde', 'النسخة الاحتياطية')}{' '}
            <code>data/raw/base_finale_backup.csv</code>
          </p>
          <p>
            <code>base_final_clean.sqlite</code> ·{' '}
            {tr(
              '54,402 accidents, 92,654 vehicles and 125,187 road users in 107 departments and 11,285 municipalities. Place names and boundaries follow INSEE and GeoJSON data.',
              '54 402 accidents, 92 654 véhicules et 125 187 usagers dans 107 départements et 11 285 communes. Les noms et les contours proviennent des données INSEE et GeoJSON.',
              '54,402 حادث و92,654 مركبة و125,187 مستخدمًا في 107 أقاليم و11,285 بلدية. تعتمد الأسماء والحدود على بيانات INSEE وGeoJSON.',
            )}
          </p>
        </div>
      </Card>
      <Card title={tr('Model evaluation', 'Évaluation des modèles', 'تقييم النماذج')}>
        <div className="space-y-3 text-sm leading-relaxed">
          <p>
            {tr(
              'The exposure grid covers 939,888 department-hour slots across 366 days. Of these, 49,753 include an accident and 890,135 do not.',
              'La grille couvre 939 888 créneaux d’une heure par département sur 366 jours. On compte 49 753 créneaux avec accident et 890 135 sans accident.',
              'تشمل الشبكة 939,888 فترة مدة كل منها ساعة في إقليم خلال 366 يومًا، منها 49,753 فترة شهدت حوادث و890,135 فترة بلا حوادث.',
            )}
          </p>
          <p>
            {tr(
              'Logistic Regression, Random Forest and Gradient Boosting were trained on January to September 2024, then tested on October to December. Baseline rates use training data only.',
              'La régression logistique, Random Forest et Gradient Boosting ont été entraînés sur les données de janvier à septembre 2024, puis testés sur le dernier trimestre. Les taux de référence utilisent uniquement la période d’entraînement.',
              'دُرّبت نماذج الانحدار اللوجستي والغابة العشوائية والتعزيز التدريجي من يناير إلى سبتمبر 2024 واختُبرت في الربع الأخير. استُخدمت بيانات التدريب فقط لحساب المعدلات المرجعية.',
            )}
          </p>
        </div>
      </Card>
      <Card title={t('Reading the figures')}>
        <div className="space-y-3 text-sm leading-relaxed">
          <p>
            {tr(
              'Each accident counts once, regardless of the number of people or vehicles involved.',
              'Chaque accident compte une seule fois, quel que soit le nombre de personnes ou de véhicules impliqués.',
              'يُحتسب الحادث مرة واحدة مهما كان عدد الأشخاص والمركبات المعنية.',
            )}
          </p>
          <p>{t('Counts are not adjusted for traffic or population.')}</p>
          <p>
            {t(
              'Events follow the original sequence of the 2024 BAAC records. This feed does not report current accidents.',
            )}
          </p>
        </div>
      </Card>
    </div>
  );
}
