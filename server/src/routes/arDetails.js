const express = require("express");
const router = express.Router();
const db = require('../db/pool');
const visibleJourneySql = require('../utils/visibleJourneySql');

// Public stats count only public journey stops (see visibleJourneySql) --
// hidden/rejected uploads used to inflate "Rocks placed", "Total stops"
// and the country/state lists.
const VISIBLE = visibleJourneySql('journey');

// GET /api/ar-details
router.get("/", async (req, res) => {
  let client;
  try {
    client = await db.connect();

    // --- Summary counts ---
    const rocksRes = await client.query("SELECT COUNT(*) AS count FROM Catalog");
    const rocksFoundRes = await client.query(`select count(distinct rock_number) from journey where ${VISIBLE}`);
    const journeysRes = await client.query(`select count(*) from journey where ${VISIBLE}`);
    const artistsRes = await client.query("SELECT COUNT(*) AS count FROM Artist");
    const countriesRes = await client.query(`
      select count(distinct
        CASE WHEN country IN ('United States', 'United States of America')
             THEN 'United States'
             ELSE country
        END
      ) from journey
      where ${VISIBLE}
    `);
    const statesRes = await client.query(`select count(distinct state) from journey where country IN ('United States', 'United States of America') and ${VISIBLE}`);

    // --- Detailed tables ---
    // ra_key lets the admin dashboard open an artist's rocks.
    const artistsTable = await client.query(`
      SELECT ra.ra_key,
             ra.display_name AS name,
	  		     ra.relation,
             COUNT(ral.rc_key) AS rocks
      FROM Artist ra
      LEFT JOIN Artist_Link ral ON ra.ra_key = ral.ra_key
      GROUP BY ra.ra_key
      ORDER BY ra.display_name;
    `);

    const countriesTable = await client.query(`
      SELECT
        CASE WHEN country IN ('United States', 'United States of America')
             THEN 'United States'
             ELSE country
        END AS name,
        COUNT(*) AS rocks
      FROM journey
      WHERE country IS NOT NULL
        AND ${VISIBLE}
      GROUP BY
        CASE WHEN country IN ('United States', 'United States of America')
             THEN 'United States'
             ELSE country
        END
      ORDER BY name;
    `);

    const statesTable = await client.query(`
      SELECT state AS name, COUNT(*) AS rocks
      FROM journey
      WHERE country IN ('United States', 'United States of America')
        AND state IS NOT NULL
        AND ${VISIBLE}
      GROUP BY state
      ORDER BY state;
    `);

    res.json({
      rocks: parseInt(rocksRes.rows[0].count, 10),
      rocksFound: parseInt(rocksFoundRes.rows[0].count, 10),
      journeys: parseInt(journeysRes.rows[0].count, 10),
      artists: parseInt(artistsRes.rows[0].count, 10),
      countries: parseInt(countriesRes.rows[0].count, 10),
      usStates: parseInt(statesRes.rows[0].count, 10),

      artistsTable: artistsTable.rows,
      countriesTable: countriesTable.rows,
      statesTable: statesTable.rows,
    });
  } catch (err) {
    console.error("Error fetching AR Details:", err);
    res.status(500).json({ error: "Failed to fetch AR details" });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
