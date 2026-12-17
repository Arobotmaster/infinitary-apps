A Secrets run on a computer that runs work tells where its files go (docs/secrets.md, "Files a run saves").
`inf:work:secret-use`'s `ended` result may carry the new optional `filesRemoved`, the number of files the run left in its private folder there, and a receipt the home answers may carry the same number.
Its answer to a `check` may carry the new optional `inPlace: true` beside `allow`: the asking task's allowance covers the run, so its script would run where it is and its files stay.
Each is sent only to a side that lists this change, because an older side's strict schema refuses an unknown field.
Without the change, a run ends as before and its receipt says nothing about removed files.
