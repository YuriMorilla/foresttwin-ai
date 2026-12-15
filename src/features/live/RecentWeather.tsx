import { displayTime } from './monitorData';
import { useWeather, modelIsCurrent, hasMeasurement } from './weatherState';
import { useSilviculture } from '../study/Silviculture';

export function WeatherSourceHealth() {
  const { data, error, missing, clock } = useWeather();
  const forest = useSilviculture();
  const current =
    data?.model_locations.filter((row) => modelIsCurrent(row, clock)).length ??
    0;
  const stations =
    data?.stations.filter((station) =>
      station.observations.some(
        (obs) =>
          hasMeasurement(obs) &&
          clock - Date.parse(obs.observed_at) < 3 * 3600_000,
      ),
    ).length ?? 0;
  return (
    <div className="source-health" aria-label="Estado das fontes">
      <span className={current === 5 && !error ? 'source-ok' : 'source-warn'}>
        <i />
        Meteorologia ·{' '}
        {error
          ? 'falha de consulta'
          : missing
            ? 'não publicada (coletor parado)'
            : !data
              ? 'consultando…'
              : `${current}/5 pontos atualizados`}
        <small>Open-Meteo / GFS · estimativas</small>
      </span>
      <span className={stations && !error ? 'source-ok' : 'source-warn'}>
        <i />
        INMET ·{' '}
        {data
          ? `${stations}/3 estações com medições recentes`
          : missing
            ? 'não publicada (coletor parado)'
            : 'consulta pendente'}
        <small>Medições de estações</small>
      </span>
      <span className={forest.data ? 'source-ok' : 'source-warn'}>
        <i />
        MapBiomas ·{' '}
        {forest.error
          ? 'indisponível'
          : forest.data
            ? 'camada disponível'
            : 'carregando…'}
        <small>Silvicultura · mapa de 2025</small>
      </span>
    </div>
  );
}

export function RecentWeather() {
  const { data, error, missing, clock } = useWeather();
  const format = (value: number | null, unit: string) =>
    value === null
      ? 'Indisponível'
      : `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${unit}`;
  return (
    <section aria-label="Meteorologia regional">
      <span className="eyebrow">Dados de modelo meteorológico</span>
      <h2>Condições meteorológicas</h2>
      <p>
        Estimativas do modelo GFS da NOAA, distribuídas pela Open-Meteo, para
        pontos de referência das sedes municipais.
      </p>
      {error && (
        <p role="alert">
          Falha ao consultar meteorologia. Dados anteriores abaixo, quando
          disponíveis.
        </p>
      )}
      {missing && (
        <p role="status">
          Meteorologia ainda não publicada. Os snapshots ficam em
          public/runtime/, fora do Git; inicie o coletor com{' '}
          <code>pnpm monitor:inmet</code> e recarregue.
        </p>
      )}
      {!data && !error && !missing && <p role="status">Consultando meteorologia…</p>}
      {data && (
        <>
          <p className="weather-time">
            Consulta do coletor {displayTime(data.checked_at)} · Brasília
          </p>
          {!data.model_locations.length && (
            <p role="alert">
              O coletor ainda não publicou a fonte alternativa.
            </p>
          )}
          {[...data.model_locations]
            .sort(
              (a, b) =>
                Number(b.code === '5008305') - Number(a.code === '5008305') ||
                a.name.localeCompare(b.name, 'pt-BR'),
            )
            .map((row) => (
              <article className="weather-card" key={row.code}>
                <div className="panel-heading">
                  <h3>{row.name}</h3>
                  <span
                    className={
                      modelIsCurrent(row, clock) && !error
                        ? 'source-ok'
                        : 'source-warn'
                    }
                  >
                    {error
                      ? 'Consulta falhou'
                      : modelIsCurrent(row, clock)
                        ? 'Atualizado'
                        : row.valid_at
                          ? 'Desatualizado'
                          : 'Indisponível'}
                  </span>
                </div>
                {row.valid_at && (
                  <p>Válido em {displayTime(row.valid_at)} · Brasília</p>
                )}
                <dl className="weather-readings">
                  <div>
                    <dt>Temperatura</dt>
                    <dd>{format(row.temperature_c, '°C')}</dd>
                  </div>
                  <div>
                    <dt>Umidade relativa</dt>
                    <dd>{format(row.humidity_pct, '%')}</dd>
                  </div>
                  <div>
                    <dt>Vento a 10 m</dt>
                    <dd>{format(row.wind_kmh, 'km/h')}</dd>
                  </div>
                  <div>
                    <dt>
                      Precipitação
                      {row.precipitation_interval_s
                        ? ` em ${row.precipitation_interval_s / 60} min`
                        : ''}
                    </dt>
                    <dd>{format(row.precipitation_mm, 'mm')}</dd>
                  </div>
                </dl>
                <details>
                  <summary>Origem, localização e horários</summary>
                  <p>
                    Open-Meteo · GFS Global · estimativa de modelo, com
                    referência na sede municipal.
                  </p>
                  <p>
                    {row.latitude}, {row.longitude} · direção do vento{' '}
                    {format(row.wind_direction_deg, '°')}
                  </p>
                  <p>
                    Validade UTC {row.valid_at ?? 'indisponível'}
                    <br />
                    Recebido UTC {row.retrieved_at ?? 'indisponível'}
                  </p>
                  <p>
                    <a href={row.source_url} target="_blank" rel="noreferrer">
                      Consultar resposta da fonte
                    </a>{' '}
                    ·{' '}
                    <a
                      href="https://open-meteo.com/en/docs"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Método e atribuição CC BY 4.0
                    </a>
                  </p>
                  {row.reason && <p>{row.reason}</p>}
                  <p className="live-hash">
                    SHA-256 {row.sha256 ?? 'indisponível'}
                  </p>
                </details>
              </article>
            ))}
          <h2>Estações INMET</h2>
          <p>Estado independente das estimativas do modelo.</p>
          {data.stations.map((station) => {
            const last = station.observations.filter(hasMeasurement).at(-1);
            return (
              <details key={station.code}>
                <summary>
                  {station.name} ·{' '}
                  {last
                    ? clock - Date.parse(last.observed_at) > 10800000
                      ? 'Desatualizada'
                      : 'Medição disponível'
                    : 'Indisponível'}
                </summary>
                <p>
                  <a href={station.url} target="_blank" rel="noreferrer">
                    INMET · {station.code}
                  </a>
                </p>
                {last ? (
                  <>
                    <p>Observação {displayTime(last.observed_at)} · Brasília</p>
                    <p>
                      {format(last.temperature_c, '°C')} ·{' '}
                      {format(last.humidity_pct, '%')} · chuva horária{' '}
                      {format(last.rain_mm, 'mm')} · vento{' '}
                      {format(last.wind_ms, 'm/s')}
                    </p>
                  </>
                ) : (
                  <p>
                    O serviço de estações retornou sem medições. As estimativas
                    acima vêm de outra fonte.
                  </p>
                )}
              </details>
            );
          })}
        </>
      )}
    </section>
  );
}
