# Read-only vehicle telemetry

The Bridge accepts the previous reading shape with SOC, odometer, range and timestamps. Development publishers may also send the optional `reading.telemetry` object. Its keys and types are allowlisted in `../vehicle-data.js`. An unavailable reading still has no payload. Malformed optional readings are rejected, and the Firebase owner check is shared with the previous contract.

## Source and freshness

The development relay reads the already-open, authenticated HYPTEC status view and forwards typed values from known paths. It makes no upstream requests. The adapter can also normalize an authorized `report` object directly. The transport sends neither the source response nor the identifiers or credentials used to get it.

- `updated_ms` is the provider report time. The existing visible browser relay extracts it to whole seconds, while the status response includes milliseconds.
- `fetched_ms` is the first time the local relay saw the report. Re-observing the same report preserves this value.
- `observed_ms` is the time the publisher observed the relay. The Bridge uses it to detect a stalled publisher.
- Readings within 125 seconds can be Live if the source and transport are online. Older readings can be displayed as Stale until expiry. Live service calculations use only fresh odometer readings.
- Valid zero and false values are sent as numbers and booleans. Missing or invalid values stay absent. The PWA displays these as unavailable.
- Charge detection distinguishes unavailable, stale, unplugged, plugged with charging unconfirmed, plugged and idle, and confirmed charging. An event time is the vehicle report time where a change was first observed in consecutive fresh reports. Detection never creates a charge receipt, sets a tariff, or calls the vehicle.

The reports use supplier tyre and door IDs. A physical corner requires a validated model-specific mapping. Charging electrical measurements, HV temperature, pack voltage, SOH and warning semantics require additional vehicle evidence. The reported vehicle location has no verified independent fix time in the sample. The owner-only Routine view shows the reported point and its report time. It does not use that point for route learning, device GPS or automated actions.

## Live test detail channel

The office detail publisher reads the captured status archive in read-only mode and publishes only fresh canonical metrics with a separate Bridge secret. Apply the additive `detail.sql` before enabling `DETAIL_PUBLISH_KEY`. The legacy publisher continues to write the same endpoint and table. The Bridge adds detail to an owner-authorized read only when the report second, SOC, ODO and range all match the primary report. Detail lookup failure leaves the primary reading available. The detail channel excludes vehicle coordinates and does not publish raw reports. Raw and Normalized archives are separate from this cache, which expires independently.

## Development relay

Use a separately provisioned base64url relay key file. `gac-relay/package_extension.py` builds the development extension outside the repository. `gac-relay/receiver.py` binds only to loopback port 18770 and authenticates every read and write with the relay key. The Python publisher supports `--check-source` to verify the relay without publishing. An authorized isolated cloud origin and a separate publish key are required to run a publisher against a cloud environment. The deployed relay on 18767 and its credentials are independent of this candidate.
